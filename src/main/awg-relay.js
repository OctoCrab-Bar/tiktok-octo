'use strict';

const crypto = require('node:crypto');
const dgram = require('node:dgram');

/**
 * Локальный UDP-релей с AmneziaWG junk-пакетами перед WireGuard handshake.
 *
 * ТСПУ в РФ распознаёт классический WireGuard по первому пакету UDP-потока
 * (Handshake Initiation: 148 байт, первый байт 0x01). Этот релей слушает
 * 127.0.0.1 и перед каждым Handshake Initiation отправляет Jc случайных
 * UDP-пакетов (40–120 байт, первый байт >= 5) из того же исходящего сокета
 * на сервер Cloudflare WARP. Сервер WARP игнорирует мусор и принимает
 * рукопожатие, а DPI-классификатор не видит сигнатуру WireGuard в начале потока.
 */

const WG_HANDSHAKE_INIT_LEN = 148;
const WG_HANDSHAKE_INIT_TYPE = 0x01;
const DEFAULT_JUNK_COUNT = 5;
const DEFAULT_JUNK_MIN = 40;
const DEFAULT_JUNK_MAX = 120;
const HANDSHAKE_DELAY_MS = 10;

function makeJunkPacket(minLen = DEFAULT_JUNK_MIN, maxLen = DEFAULT_JUNK_MAX) {
  const span = Math.max(1, maxLen - minLen + 1);
  const len = minLen + crypto.randomInt(span);
  const buf = crypto.randomBytes(len);
  // Исключаем типы пакетов WireGuard (1..4) в первом байте.
  if (buf[0] <= 4) buf[0] = 5 + crypto.randomInt(245);
  return buf;
}

function startAwgRelay(
  targetHost,
  targetPort,
  { junkCount = DEFAULT_JUNK_COUNT, junkMin = DEFAULT_JUNK_MIN, junkMax = DEFAULT_JUNK_MAX } = {},
) {
  return new Promise((resolve, reject) => {
    const localSock = dgram.createSocket('udp4');
    const remoteSock = dgram.createSocket('udp4');
    let closed = false;
    let clientAddr = '';
    let clientPort = 0;

    const close = () => {
      if (closed) return;
      closed = true;
      try {
        localSock.close();
      } catch {
        /* сокет уже закрыт */
      }
      try {
        remoteSock.close();
      } catch {
        /* сокет уже закрыт */
      }
    };

    localSock.on('error', () => {
      /* игнорируем transient UDP-ошибки */
    });
    remoteSock.on('error', () => {
      /* игнорируем transient UDP-ошибки */
    });

    remoteSock.on('message', (msg) => {
      if (closed || !clientAddr || !clientPort) return;
      try {
        localSock.send(msg, clientPort, clientAddr);
      } catch {
        /* сокет закрывается */
      }
    });

    localSock.on('message', (msg, rinfo) => {
      if (closed) return;
      clientAddr = rinfo.address;
      clientPort = rinfo.port;

      if (
        junkCount > 0 &&
        msg.length === WG_HANDSHAKE_INIT_LEN &&
        msg[0] === WG_HANDSHAKE_INIT_TYPE
      ) {
        for (let i = 0; i < junkCount; i += 1) {
          try {
            remoteSock.send(makeJunkPacket(junkMin, junkMax), targetPort, targetHost);
          } catch {
            /* ignore */
          }
        }
        const timer = setTimeout(() => {
          if (closed) return;
          try {
            remoteSock.send(msg, targetPort, targetHost);
          } catch {
            /* ignore */
          }
        }, HANDSHAKE_DELAY_MS);
        timer.unref?.();
        return;
      }

      try {
        remoteSock.send(msg, targetPort, targetHost);
      } catch {
        /* ignore */
      }
    });

    localSock.once('error', (err) => {
      if (!closed) {
        close();
        reject(err);
      }
    });

    localSock.bind(0, '127.0.0.1', () => {
      const addr = localSock.address();
      resolve({
        host: '127.0.0.1',
        port: addr.port,
        close,
      });
    });
  });
}

module.exports = {
  WG_HANDSHAKE_INIT_LEN,
  WG_HANDSHAKE_INIT_TYPE,
  makeJunkPacket,
  startAwgRelay,
};
