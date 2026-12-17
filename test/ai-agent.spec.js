'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');
const aiProviders = require('../src/main/ai-providers');
const aiPluginCheck = require('../src/main/ai-plugin-check');
const { createAiStore } = require('../src/main/ai-store');
const { readZip } = require('../src/main/plugins/zip');

/**
 * Тесты ИИ-агента «Окти»:
 *  • unit-проверки провайдеров, валидации URL, маскирования ключей и форматов OpenAI/Anthropic/Gemini;
 *  • живой E2E в Electron: включение в Экспериментальных, привязка ключа, тест и модели,
 *    настроение спрайтов (normal / writing / error), выполнение команд, создание и
 *    применение плагина через карточку подтверждения.
 */

test('ai-providers: валидация URL, маскирование ключей и форматы OpenAI/Anthropic/Gemini', async () => {
  expect(aiProviders.validateEndpointUrl('https://api.openai.com/v1/')).toEqual({
    ok: true,
    error: '',
    url: 'https://api.openai.com/v1',
    isLocal: false,
  });
  expect(aiProviders.validateEndpointUrl('http://127.0.0.1:11434/v1').ok).toBe(true);
  expect(aiProviders.validateEndpointUrl('http://localhost:8080/v1').ok).toBe(true);
  expect(aiProviders.validateEndpointUrl('http://evil.example.com/v1').ok).toBe(false);
  expect(aiProviders.validateEndpointUrl('https://user:pass@api.openai.com/v1').ok).toBe(false);

  expect(aiProviders.maskApiKey('')).toBe('');
  expect(aiProviders.maskApiKey('short')).toBe('••••••');
  expect(aiProviders.maskApiKey('sk-1234567890abcdef')).toBe('sk-1••••cdef');

  const sampleTools = [
    {
      name: 'tiktok_search',
      description: 'Search',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string' } },
        required: ['query'],
      },
    },
  ];

  // OpenAI tool call parsing
  let capturedUrl = '';
  let capturedHeaders = null;
  let capturedBody = null;
  const openAiRes = await aiProviders.completeTurn({
    config: {
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
    },
    apiKey: 'sk-test-123456789',
    systemPrompt: 'Sys',
    messages: [{ role: 'user', content: 'Hi' }],
    tools: sampleTools,
    fetchFn: async (url, init) => {
      capturedUrl = url;
      capturedHeaders = init.headers;
      capturedBody = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'call_1',
                    function: { name: 'tiktok_search', arguments: '{"query":"cats"}' },
                  },
                ],
              },
            },
          ],
        }),
      };
    },
  });
  expect(capturedUrl).toBe('https://api.openai.com/v1/chat/completions');
  expect(capturedHeaders.Authorization).toBe('Bearer sk-test-123456789');
  expect(capturedBody.temperature).toBe(0.2);
  expect(capturedBody.tools).toHaveLength(1);
  expect(openAiRes.toolCalls).toEqual([
    { id: 'call_1', name: 'tiktok_search', args: { query: 'cats' } },
  ]);

  // parseJsonArgs & stripThinkTags handle reasoning blocks, fenced JSON, trailing commas, and array content
  expect(aiProviders.stripThinkTags('<think>reasoning\nhere</think>\n\nПривет!')).toBe('Привет!');
  expect(aiProviders.parseJsonArgs('```json\n{"action":"like","limit":5,}\n```')).toEqual({
    action: 'like',
    limit: 5,
  });
  const arrayMsgRes = aiProviders.parseOpenAiResponse({
    choices: [
      {
        message: {
          content: [
            { type: 'text', text: '<think>step 1</think>' },
            { type: 'text', text: 'Готово!' },
          ],
        },
      },
    ],
  });
  expect(arrayMsgRes.text).toBe('Готово!');

  // Anthropic tool use parsing
  const anthRes = await aiProviders.completeTurn({
    config: {
      provider: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      model: 'claude-sonnet-4-20250514',
    },
    apiKey: 'sk-ant-123456789',
    systemPrompt: 'Sys',
    messages: [
      { role: 'user', content: 'Search' },
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 't1', name: 'tiktok_search', args: { query: 'a' } }],
      },
      { role: 'tool', toolCallId: 't1', name: 'tiktok_search', content: '{"ok":true}' },
    ],
    tools: sampleTools,
    fetchFn: async (url, init) => {
      expect(url).toBe('https://api.anthropic.com/v1/messages');
      expect(init.headers['x-api-key']).toBe('sk-ant-123456789');
      const body = JSON.parse(init.body);
      expect(body.tools[0].input_schema.type).toBe('object');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          content: [{ type: 'text', text: 'Done!' }],
        }),
      };
    },
  });
  expect(anthRes.text).toBe('Done!');
  expect(anthRes.toolCalls).toEqual([]);

  // Gemini functionCall parsing (API key sent via header, not URL)
  const gemRes = await aiProviders.completeTurn({
    config: {
      provider: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-2.5-flash',
    },
    apiKey: 'AIzaTestKey1234',
    systemPrompt: 'Sys',
    messages: [{ role: 'user', content: 'Run' }],
    tools: sampleTools,
    fetchFn: async (url, init) => {
      expect(url).toBe(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
      );
      expect(url).not.toContain('AIzaTestKey1234');
      expect(init.headers['x-goog-api-key']).toBe('AIzaTestKey1234');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [{ functionCall: { name: 'tiktok_search', args: { query: 'dog' } } }],
              },
            },
          ],
        }),
      };
    },
  });
  expect(gemRes.toolCalls).toHaveLength(1);
  expect(gemRes.toolCalls[0].name).toBe('tiktok_search');
  expect(gemRes.toolCalls[0].args).toEqual({ query: 'dog' });

  // OpenRouter metadata error extraction (avoids bare "Provider returned error")
  await expect(
    aiProviders.completeTurn({
      config: {
        provider: 'openrouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        model: 'openrouter/free',
      },
      apiKey: 'sk-or-test',
      messages: [{ role: 'user', content: 'Hi' }],
      fetchFn: async () => ({
        ok: false,
        status: 429,
        text: async () =>
          JSON.stringify({
            error: {
              message: 'Provider returned error',
              metadata: {
                provider_name: 'Venice',
                raw: JSON.stringify({ error: { message: 'Rate limit exceeded upstream' } }),
              },
            },
          }),
      }),
    }),
  ).rejects.toThrow(/Venice: Rate limit exceeded upstream/);

  // Static CSP & sandbox checks for AI-generated plugins
  expect(
    aiPluginCheck.validatePluginStatic(
      { id: 'ai.bad', main: 'index.js', permissions: ['ui'] },
      { 'index.js': 'octo.onActivate(() => {});' },
    ).ok,
  ).toBe(false);

  expect(
    aiPluginCheck.validatePluginStatic(
      { id: 'ai.csp', main: 'index.js', permissions: ['ui:window'] },
      {
        'index.js': "octo.onActivate(() => octo.ui.window.open({ file: 'panel.html' }));",
        'panel.html': '<!doctype html><script>alert(1)</script>',
      },
    ).ok,
  ).toBe(false);

  expect(
    aiPluginCheck.validatePluginStatic(
      { id: 'ai.bad-theme', main: 'index.js', permissions: [] },
      { 'index.js': 'octo.onActivate(() => octo.onTheme(() => {}));' },
    ).ok,
  ).toBe(false);

  expect(
    aiPluginCheck.validatePluginStatic(
      { id: 'ai.bad-css-case', main: 'index.js', permissions: ['page:css'] },
      { 'index.js': "octo.onActivate(() => octo.page.injectCss('body{}'));" },
    ).ok,
  ).toBe(false);

  expect(
    aiPluginCheck.validatePluginStatic(
      { id: 'ai.bad-onclick', main: 'index.js', permissions: ['ui:window'] },
      {
        'index.js':
          "octo.onActivate(() => octo.ui.toolbar.add({ id: 'b', title: 'X', icon: 'star', onClick: () => {} }));",
      },
    ).ok,
  ).toBe(false);

  expect(
    aiPluginCheck.validatePluginStatic(
      { id: 'ai.bad-icon', main: 'index.js', permissions: ['ui:window'] },
      {
        'index.js':
          "octo.onActivate(() => octo.ui.toolbar.add({ id: 'b', title: 'X', icon: 'calculate', run: () => {} }));",
      },
    ).ok,
  ).toBe(false);

  expect(
    aiPluginCheck.validatePluginStatic(
      { id: 'ai.missing-perm', main: 'index.js', permissions: [] },
      {
        'index.js':
          "octo.onActivate(() => octo.ui.toolbar.add({ id: 'b', title: 'X', icon: 'sparkle', run: () => {} }));",
      },
    ).ok,
  ).toBe(false);

  expect(
    aiPluginCheck.validatePluginStatic(
      {
        id: 'ai.bad-cs-js',
        main: 'index.js',
        permissions: ['page:script'],
        contentScripts: [{ id: 'cs', js: ['content.js'] }],
      },
      { 'index.js': 'octo.onActivate(() => {});', 'content.js': 'console.log(1);' },
    ).ok,
  ).toBe(false);

  expect(
    aiPluginCheck.validatePluginStatic(
      { id: 'ai.bad-shell-css', main: 'index.js', permissions: ['page:css'] },
      {
        'index.js': "octo.onActivate(() => octo.page.setCSS('s', '#btnPanel { color: yellow; }'));",
      },
    ).ok,
  ).toBe(false);

  expect(
    aiPluginCheck.validatePluginStatic(
      { id: 'ai.calc', main: 'index.js', permissions: ['ui:window'] },
      {
        'index.js':
          "octo.onActivate(() => octo.ui.toolbar.add({ id: 'b', title: 'Calc', icon: '🧮', run: () => octo.ui.window.open({ id: 'w', title: 'Calc', file: 'panel.html', width: 300, height: 400 }) }));",
        'panel.html':
          '<!doctype html><link rel="stylesheet" href="__octo_ui.css" /><script src="panel.js"></script>',
        'panel.js': 'document.body.dataset.ready = "1";',
      },
    ).ok,
  ).toBe(true);
});

async function waitForWindow(app, predicate, label) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`окно не появилось: ${label}`);
}

function startMockServer() {
  let forceError = false;
  let holdNextMs = 0;
  let lastAuthHeader = '';
  let lastConfirmSummaryHadTools = null;
  const exportedFiles = [];

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      const bodyStr = Buffer.concat(chunks).toString('utf8');
      if (req.url === '/mock-feed' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html>
          <html><body>
            <article data-e2e="recommend-list-item-container">
              <video width="320" height="560" paused></video>
              <a href="/@octo_author">@octo_author</a>
              <p data-e2e="video-desc">Тестовый ролик</p>
              <a href="/@octo_author/video/7714126508079484181">video</a>
              <button type="button" id="likeBtn" data-e2e="like-icon" aria-pressed="false"
                onclick="this.setAttribute('aria-pressed', this.getAttribute('aria-pressed') === 'true' ? 'false' : 'true')">Like</button>
              <button type="button" id="favBtn" data-e2e="bookmark-icon" aria-pressed="false"
                onclick="this.setAttribute('aria-pressed', 'true')">Fav</button>
            </article>
          </body></html>`);
        return;
      }

      if (req.url === '/v1/models' && req.method === 'GET') {
        lastAuthHeader = req.headers.authorization || '';
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            data: [{ id: 'octi-mock-model' }, { id: 'octi-fast-model' }],
          }),
        );
        return;
      }

      if (req.url === '/v1/chat/completions' && req.method === 'POST') {
        lastAuthHeader = req.headers.authorization || '';
        if (holdNextMs > 0) {
          const wait = holdNextMs;
          holdNextMs = 0;
          await new Promise((r) => setTimeout(r, wait));
        }
        if (forceError) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'Simulated provider error' } }));
          return;
        }

        const reqJson = JSON.parse(bodyStr || '{}');
        const msgs = Array.isArray(reqJson.messages) ? reqJson.messages : [];
        const lastMsg = msgs[msgs.length - 1];
        const lastUser = [...msgs].reverse().find((m) => m.role === 'user')?.content || '';

        if (lastMsg?.role === 'user' && /Say OK/i.test(lastUser)) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }));
          return;
        }

        if (lastMsg?.role === 'user' && /AMOLED/i.test(lastUser)) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: '',
                    tool_calls: [
                      {
                        id: 'call_amoled',
                        type: 'function',
                        function: {
                          name: 'configure_settings',
                          arguments: JSON.stringify({ themeAmoled: true }),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
          );
          return;
        }

        if (lastMsg?.role === 'user' && /лайк/i.test(lastUser)) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: '',
                    tool_calls: [
                      {
                        id: 'call_like',
                        type: 'function',
                        function: {
                          name: 'tiktok_interact',
                          arguments: JSON.stringify({ action: 'like' }),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
          );
          return;
        }

        if (lastMsg?.role === 'user' && /сборк/i.test(lastUser)) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: '',
                    tool_calls: [
                      {
                        id: 'call_bundle',
                        type: 'function',
                        function: {
                          name: 'bundle_tools',
                          arguments: JSON.stringify({
                            action: 'apply_bundle',
                            name: 'Focus Set',
                            settings: { adsSkip: true },
                            exportToDownloads: true,
                          }),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
          );
          return;
        }

        if (lastMsg?.role === 'user' && /желтый|жёлтый|настроек/i.test(lastUser)) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: '',
                    tool_calls: [
                      {
                        id: 'call_ui_custom',
                        type: 'function',
                        function: {
                          name: 'customize_ui',
                          arguments: JSON.stringify({
                            action: 'set_component',
                            id: 'Настройки',
                            fgColor: 'жёлтый',
                          }),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
          );
          return;
        }

        if (lastMsg?.role === 'user' && /почини плагин ai\.broken-demo/i.test(lastUser)) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: '',
                    tool_calls: [
                      {
                        id: 'call_fix_plugin',
                        type: 'function',
                        function: {
                          name: 'plugin_tools',
                          arguments: JSON.stringify({
                            action: 'create_or_update',
                            updateExisting: true,
                            manifest: {
                              id: 'ai.broken-demo',
                              name: 'Broken Demo',
                              version: '1.0.1',
                              description: 'Исправленный плагин',
                              main: 'index.js',
                              permissions: ['ui:window'],
                            },
                            files: {
                              'index.js':
                                "octo.onActivate(() => { octo.ui.toolbar.add({ id: 'ok', title: 'Fixed', icon: 'sparkle', run: () => octo.notify('ok') }); });",
                            },
                            enable: true,
                          }),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
          );
          return;
        }

        if (lastMsg?.role === 'user' && /сломанный плагин/i.test(lastUser)) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: '',
                    tool_calls: [
                      {
                        id: 'call_broken_plugin',
                        type: 'function',
                        function: {
                          name: 'plugin_tools',
                          arguments: JSON.stringify({
                            action: 'create_or_update',
                            manifest: {
                              id: 'ai.broken-demo',
                              name: 'Broken Demo',
                              version: '1.0.0',
                              description: 'С падением в onActivate',
                              main: 'index.js',
                              permissions: ['ui:window'],
                            },
                            files: {
                              'index.js':
                                "octo.onActivate(() => { octo.ui.toolbar.add({ id: 'b', title: 'B', icon: 'sparkle', run: () => {} }); throw new Error('broken runtime test'); });",
                            },
                            enable: true,
                          }),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
          );
          return;
        }

        if (lastMsg?.role === 'user' && /плагин/i.test(lastUser)) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: '',
                    tool_calls: [
                      {
                        id: 'call_plugin',
                        type: 'function',
                        function: {
                          name: 'plugin_tools',
                          arguments: JSON.stringify({
                            action: 'create_or_update',
                            manifest: {
                              id: 'ai.test-hello',
                              name: 'AI Test Hello',
                              version: '1.0.0',
                              description: 'Отдельное окно от Окти',
                              main: 'index.js',
                              permissions: ['ui:window'],
                            },
                            files: {
                              'index.js':
                                "octo.onActivate(() => { octo.ui.toolbar.add({ id: 'calc', title: 'Calc', icon: 'sparkle', run: () => octo.ui.window.open({ id: 'calc-win', title: 'AI Test Hello', file: 'panel.html', width: 320, height: 420 }) }); });",
                              'panel.html':
                                '<!doctype html><html><head><link rel="stylesheet" href="__octo_ui.css" /></head><body class="octo-page"><div id="out" class="octo-card">0</div><script src="panel.js"></script></body></html>',
                              'panel.js': "document.getElementById('out').textContent = 'ready';",
                            },
                            enable: true,
                          }),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
          );
          return;
        }

        if (lastMsg?.role === 'tool') {
          const toolData = JSON.parse(lastMsg.content || '{}');
          if (toolData?.exported?.path) exportedFiles.push(toolData.exported.path);
          let reply = 'Готово, **настройка** применена!\n\n- Пункт `alpha`\n- Пункт **бета**';
          if (toolData.requiresConfirmation) {
            lastConfirmSummaryHadTools = Boolean(reqJson.tools?.length);
            reply = 'Подготовила плагин — нажмите «Подтвердить» в карточке!';
          } else if (toolData.action === 'like') {
            reply = 'Лайк поставлен!';
          } else if (toolData.config?.fgColor) {
            reply = 'Шрифт кнопки настроек теперь жёлтый!';
          } else if (toolData.exported?.filename) {
            reply = `Сборка применена и сохранена в \`${toolData.exported.filename}\`!`;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ choices: [{ message: { content: reply } }] }));
          return;
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: 'Привет! Я Окти.' } }] }));
        return;
      }

      res.writeHead(404);
      res.end();
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const origin = `http://127.0.0.1:${addr.port}`;
      resolve({
        origin,
        url: `${origin}/v1`,
        setForceError: (v) => {
          forceError = Boolean(v);
        },
        setHoldNextMs: (ms) => {
          holdNextMs = Number(ms) || 0;
        },
        getLastAuthHeader: () => lastAuthHeader,
        getLastConfirmSummaryHadTools: () => lastConfirmSummaryHadTools,
        getExportedFiles: () => [...exportedFiles],
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

test('Окти (ИИ-агент): настройки, состояния спрайтов, команды, плагин и ошибка', async () => {
  test.setTimeout(90_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-ai-agent-'));
  const mock = await startMockServer();
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: `${mock.origin}/mock-feed`,
      },
    });

    await app.firstWindow();
    const page = await waitForWindow(
      app,
      (candidate) => candidate.url().startsWith('file://'),
      'полоса заголовка',
    );
    await expect(page.locator('#panelVersion')).toContainText('v');

    // По умолчанию ИИ-агент выключен и кнопки в шапке нет.
    await expect(page.locator('#btnAgent')).toBeHidden();

    // Включаем Окти в «Настройки → Экспериментальные».
    await page.click('#btnPanel');
    await page.click('[data-cat-head="experimental"]');
    await expect(page.locator('#rowAiAgent')).toBeVisible();
    await page.click('#rowAiAgent');
    await expect(page.locator('#rowAiAgent')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('#agentSettingsBox')).toBeVisible();
    await expect(page.locator('#btnAgent')).toBeVisible();
    await expect(page.locator('#btnAgentAvatar')).toHaveAttribute('src', /octi-normal\.png$/);

    // Привязываем свой провайдер, URL, ключ и модель.
    await page.selectOption('#agentProviderSelect', 'custom');
    await page.fill('#agentBaseUrlInput', mock.url);
    await page.locator('#agentBaseUrlInput').press('Enter');
    await page.fill('#agentApiKeyInput', 'sk-secret-e2e-9876');
    await page.click('#btnAgentKeySave');

    await expect(page.locator('#agentKeyBadge')).toHaveText('sk-s••••9876');
    await expect(page.locator('#agentApiKeyInput')).toHaveValue('');

    // Загружаем модели и проверяем подключение.
    await page.click('#btnAgentFetchModels');
    await expect(page.locator('#agentModelsStatus')).toContainText('2');
    await page.fill('#agentModelInput', 'octi-mock-model');
    await page.click('#btnAgentModelApply');

    await page.click('#btnAgentTest');
    await expect(page.locator('#agentTestStatus')).toContainText('octi-mock-model');
    expect(mock.getLastAuthHeader()).toBe('Bearer sk-secret-e2e-9876');

    // Сырой ключ не должен попадать в window.octo / state.
    const leaked = await page.evaluate(() => JSON.stringify(window.octo?.ui || {}));
    expect(leaked).not.toContain('sk-secret-e2e-9876');

    // Закрываем настройки и открываем выдвижную панель Окти.
    await page.click('#btnPanelClose');
    await page.click('#btnAgent');
    await expect(page.locator('#agentPopover')).toBeVisible();
    await expect(page.locator('#agentHeadAvatar')).toHaveAttribute('src', /octi-normal\.png$/);

    // Внутреннее поле ввода не должно рисовать квадратную рамку при :focus-visible.
    await page.locator('#agentInput').focus();
    const outlineStyle = await page
      .locator('#agentInput')
      .evaluate((el) => getComputedStyle(el).outlineStyle);
    expect(outlineStyle).toBe('none');

    // Во время запроса спрайт переключается на writing, затем возвращается в normal; Markdown рендерится без сырых звёздочек.
    mock.setHoldNextMs(450);
    await page.fill('#agentInput', 'Включи AMOLED тему');
    await page.click('#btnAgentSend');
    await expect(page.locator('#btnAgentAvatar')).toHaveAttribute('src', /octi-writing\.png$/);
    await expect(page.locator('#agentHeadAvatar')).toHaveAttribute('src', /octi-writing\.png$/);
    await expect(page.locator('#agentMessages')).toContainText('Готово, настройка применена!');
    await expect(page.locator('#agentMessages strong')).toContainText(['настройка', 'бета']);
    await expect(page.locator('#agentMessages .agent-inline-code')).toContainText('alpha');
    const renderedMsgs = await page.locator('#agentMessages').textContent();
    expect(renderedMsgs).not.toContain('**');
    expect(renderedMsgs).not.toContain('`');
    await expect(page.locator('#btnAgentAvatar')).toHaveAttribute('src', /octi-normal\.png$/);
    await expect(page.locator('html')).toHaveAttribute('data-amoled', 'true');

    // Лайк на текущем видео нажимает реальную кнопку в странице.
    await page.fill('#agentInput', 'Поставь лайк на видео');
    await page.click('#btnAgentSend');
    await expect(page.locator('#agentMessages')).toContainText('Лайк поставлен!');
    const likedOnFeed = await app.evaluate(({ webContents }) => {
      const target = webContents
        .getAllWebContents()
        .find((wc) => !wc.isDestroyed() && /\/mock-feed$/.test(wc.getURL()));
      return target
        ? target.executeJavaScript(
            "document.getElementById('likeBtn')?.getAttribute('aria-pressed')",
          )
        : null;
    });
    expect(likedOnFeed).toBe('true');

    // Покомпонентная настройка интерфейса (customize_ui) меняет цвет «Настройки» без создания плагина.
    await page.fill('#agentInput', 'Поменяй компонент настроек на желтый шрифт');
    await page.click('#btnAgentSend');
    await expect(page.locator('#agentMessages')).toContainText(
      'Шрифт кнопки настроек теперь жёлтый!',
    );
    await expect(page.locator('#btnPanel')).toHaveCSS('color', 'rgb(255, 214, 0)');

    // Создание плагина с отдельным окном показывает карточку подтверждения один раз (allowTools=false на сводке) и проверяет активацию.
    await page.fill('#agentInput', 'Напиши плагин калькулятора');
    await page.click('#btnAgentSend');
    await expect(page.locator('.agent-confirm-card')).toBeVisible();
    await expect(page.locator('.agent-confirm-card')).toContainText('AI Test Hello');
    expect(mock.getLastConfirmSummaryHadTools()).toBe(false);
    const buildStepsForMsg = await page
      .locator('.agent-msg--assistant')
      .last()
      .locator('.agent-step-chip', { hasText: 'Собираю плагин' })
      .count();
    expect(buildStepsForMsg).toBe(1);

    await page.click('[data-agent-confirm]');
    await expect(page.locator('.agent-confirm-status')).toContainText('Выполнено');
    await expect(page.locator('.agent-confirm-summary').last()).toContainText('кнопок в полосе: 1');

    // Сломанный плагин ловит ошибку runtime в onActivate и предлагает кнопку «Починить через Окти».
    await page.fill('#agentInput', 'Сделай сломанный плагин');
    await page.click('#btnAgentSend');
    await expect(page.locator('.agent-confirm-card').last()).toContainText('Broken Demo');
    await page.locator('[data-agent-confirm]').last().click();
    await expect(page.locator('.agent-confirm-status.is-error').last()).toContainText(
      'broken runtime test',
    );
    await expect(page.locator('[data-agent-fix-plugin]').last()).toBeVisible();
    await page.locator('[data-agent-fix-plugin]').last().click();
    await expect(page.locator('.agent-confirm-card').last()).toContainText('Broken Demo v1.0.1');
    await page.locator('[data-agent-confirm]').last().click();
    await expect(page.locator('.agent-confirm-status').last()).toContainText('Выполнено');

    // Проверяем активные плагины, выключаем плагин (незагруженная запись) и открываем Менеджер плагинов (регрессия state.pluginStorageBytes).
    await page.click('#btnPluginsActive');
    await expect(page.locator('#pluginsPopoverList')).toContainText('AI Test Hello');
    await page.locator('[data-quick-plugin-toggle="ai.test-hello"]').click();
    await page.click('#btnPluginsManager');
    await expect(page.locator('#pluginsPanel')).toBeVisible();
    await expect(page.locator('#pluginsVersion')).toContainText('v');
    await expect(page.locator('#installedList')).toContainText('AI Test Hello');
    await expect(page.locator('#pluginsToast')).toBeHidden();
    await page.click('#btnPluginsClose');

    // Возвращаемся в Окти, применяем сборку и проверяем реальный ZIP-экспорт.
    await page.click('#btnAgent');
    await expect(page.locator('#agentPopover')).toBeVisible();
    await page.fill('#agentInput', 'Собери сборку');
    await page.click('#btnAgentSend');
    await expect(page.locator('#agentMessages')).toContainText('tiktok-octo-bundle-focus-set.zip');
    const exported = mock.getExportedFiles();
    expect(exported.length).toBeGreaterThan(0);
    const zipEntries = readZip(fs.readFileSync(exported[0]));
    expect(zipEntries.has('bundle.json')).toBe(true);
    const exportedBundle = JSON.parse(zipEntries.get('bundle.json').toString('utf8'));
    expect(exportedBundle.name).toBe('Focus Set');
    expect(exportedBundle.settings.adsSkip).toBe(true);

    // При ошибке провайдера спрайт меняется на error.
    mock.setForceError(true);
    await page.fill('#agentInput', 'Привет');
    await page.click('#btnAgentSend');
    await expect(page.locator('#btnAgentAvatar')).toHaveAttribute('src', /octi-error\.png$/);
    await expect(page.locator('#agentHeadAvatar')).toHaveAttribute('src', /octi-error\.png$/);
    await expect(page.locator('#agentMessages')).toContainText('Simulated provider error');
  } finally {
    for (const file of mock.getExportedFiles()) {
      fs.rmSync(file, { force: true });
    }
    await app?.close();
    await mock.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('ai-providers: мультимодальные images и потоковый streamTurn (SSE + JSON fallback)', async () => {
  const sampleImg = { mimeType: 'image/png', base64: 'iVBORw0KGgo=' };
  const sampleDataUrl = 'data:image/png;base64,iVBORw0KGgo=';
  const openAiMsgs = aiProviders.buildOpenAiMessages('', [
    { role: 'user', content: 'Describe frame', images: [sampleImg] },
  ]);
  expect(openAiMsgs).toEqual([
    {
      role: 'user',
      content: [
        { type: 'text', text: 'Describe frame' },
        { type: 'image_url', image_url: { url: sampleDataUrl } },
      ],
    },
  ]);

  const anthropicMsgs = aiProviders.buildAnthropicMessages([
    { role: 'user', content: 'Describe frame', images: [sampleImg] },
  ]);
  expect(anthropicMsgs[0].content).toEqual([
    {
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' },
    },
    { type: 'text', text: 'Describe frame' },
  ]);

  const geminiContents = aiProviders.buildGeminiContents([
    { role: 'user', content: 'Describe frame', images: [sampleImg] },
  ]);
  expect(geminiContents[0].parts).toEqual([
    { text: 'Describe frame' },
    { inlineData: { mimeType: 'image/png', data: 'iVBORw0KGgo=' } },
  ]);

  const sseChunks = [
    Buffer.from('data: {"choices":[{"delta":{"content":"Привет"}}]}\n\n', 'utf8'),
    Buffer.from('data: {"choices":[{"delta":{"content":", мир!"}}]}\n\ndata: [DONE]\n\n', 'utf8'),
  ];
  const deltas = [];
  const sseRes = await aiProviders.streamTurn({
    config: { provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
    apiKey: 'sk-test-123456789',
    messages: [{ role: 'user', content: 'Hi' }],
    onDelta: (d) => deltas.push(d),
    fetchFn: async () => {
      let idx = 0;
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'text/event-stream' },
        body: {
          getReader: () => ({
            read: async () =>
              idx < sseChunks.length
                ? { done: false, value: sseChunks[idx++] }
                : { done: true, value: undefined },
          }),
        },
      };
    },
  });
  expect(deltas).toEqual(['Привет', ', мир!']);
  expect(sseRes.text).toBe('Привет, мир!');

  const fallbackDeltas = [];
  const jsonRes = await aiProviders.streamTurn({
    config: { provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
    apiKey: 'sk-test-123456789',
    messages: [{ role: 'user', content: 'Hi' }],
    onDelta: (d) => fallbackDeltas.push(d),
    fetchFn: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ choices: [{ message: { content: 'JSON fallback ok' } }] }),
    }),
  });
  expect(fallbackDeltas).toEqual(['JSON fallback ok']);
  expect(jsonRes.text).toBe('JSON fallback ok');
});

test('ai-providers 2.0: стриминг с tool_calls (OpenAI/Anthropic/Gemini), think-фильтр, ретраи и безопасная обрезка', async () => {
  const makeSseResponse = (lines) => {
    const chunks = lines.map((line) => Buffer.from(line, 'utf8'));
    let idx = 0;
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'text/event-stream' },
      body: {
        getReader: () => ({
          read: async () =>
            idx < chunks.length
              ? { done: false, value: chunks[idx++] }
              : { done: true, value: undefined },
        }),
      },
    };
  };

  // 1) OpenAI SSE with incremental tool_calls + usage + split <think> tag
  const openAiDeltas = [];
  const openAiToolRes = await aiProviders.streamTurn({
    config: { provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini' },
    apiKey: 'sk-test-123456789',
    messages: [{ role: 'user', content: 'Check' }],
    tools: [
      {
        name: 'get_app_context',
        description: 'Ctx',
        parameters: { type: 'object', properties: {} },
      },
    ],
    onDelta: (d) => openAiDeltas.push(d),
    fetchFn: async () =>
      makeSseResponse([
        'data: {"choices":[{"delta":{"content":"<thi"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"nk>secret</think>Готово"}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_s1","function":{"name":"watch_stats_and_downloads","arguments":"{\\"action\\":"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"get_stats\\"}"}}]}}]}\n\n',
        'data: {"usage":{"prompt_tokens":120,"completion_tokens":35,"total_tokens":155}}\n\ndata: [DONE]\n\n',
      ]),
  });
  expect(openAiDeltas.join('')).toBe('Готово');
  expect(openAiToolRes.toolCalls).toEqual([
    { id: 'call_s1', name: 'watch_stats_and_downloads', args: { action: 'get_stats' } },
  ]);
  expect(openAiToolRes.usage).toEqual({ inputTokens: 120, outputTokens: 35, totalTokens: 155 });

  // 2) Anthropic SSE with tool_use + input_json_delta + usage
  const anthRes = await aiProviders.streamTurn({
    config: {
      provider: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      model: 'claude-sonnet-4-20250514',
    },
    apiKey: 'sk-ant-123456789',
    messages: [{ role: 'user', content: 'Look' }],
    tools: [
      {
        name: 'inspect_visual',
        description: 'See',
        parameters: { type: 'object', properties: {} },
      },
    ],
    fetchFn: async () =>
      makeSseResponse([
        'data: {"type":"message_start","message":{"usage":{"input_tokens":80}}}\n\n',
        'data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"tu_1","name":"inspect_visual","input":{}}}\n\n',
        'data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"target\\":\\"video"}}\n\n',
        'data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"_frame\\"}"}}\n\n',
        'data: {"type":"message_delta","usage":{"output_tokens":22}}\n\n',
      ]),
  });
  expect(anthRes.toolCalls).toEqual([
    { id: 'tu_1', name: 'inspect_visual', args: { target: 'video_frame' } },
  ]);
  expect(anthRes.usage).toEqual({ inputTokens: 80, outputTokens: 22, totalTokens: 102 });

  // 3) Gemini SSE with thought skip + functionCall + usageMetadata
  const gemDeltas = [];
  const gemRes = await aiProviders.streamTurn({
    config: {
      provider: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-2.5-flash',
    },
    apiKey: 'AIzaTestKey1234',
    messages: [{ role: 'user', content: 'Save' }],
    tools: [
      { name: 'agent_memory', description: 'Mem', parameters: { type: 'object', properties: {} } },
    ],
    onDelta: (d) => gemDeltas.push(d),
    fetchFn: async () =>
      makeSseResponse([
        'data: {"candidates":[{"content":{"parts":[{"text":"internal","thought":true},{"text":"Запомнила"}]}}]}\n\n',
        'data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"agent_memory","args":{"action":"save","text":"Любит монтаж"}}}]}}],"usageMetadata":{"promptTokenCount":50,"candidatesTokenCount":15,"totalTokenCount":65}}\n\n',
      ]),
  });
  expect(gemDeltas.join('')).toBe('Запомнила');
  expect(gemRes.toolCalls).toHaveLength(1);
  expect(gemRes.toolCalls[0].name).toBe('agent_memory');
  expect(gemRes.toolCalls[0].args).toEqual({ action: 'save', text: 'Любит монтаж' });
  expect(gemRes.usage).toEqual({ inputTokens: 50, outputTokens: 15, totalTokens: 65 });

  // 4) fetchWithRetry recovers after transient 429
  let attempts = 0;
  const retryRes = await aiProviders.completeTurn({
    config: { provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini' },
    apiKey: 'sk-test-123456789',
    messages: [{ role: 'user', content: 'Retry me' }],
    fetchFn: async () => {
      attempts += 1;
      if (attempts === 1) {
        return {
          ok: false,
          status: 429,
          headers: { get: () => '0.2' },
          text: async () => '{"error":{"message":"rate limited"}}',
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ message: { content: 'Recovered!' } }] }),
      };
    },
  });
  expect(attempts).toBe(2);
  expect(retryRes.text).toBe('Recovered!');

  // 5) trimConversation never orphans tool_result or splits assistant.toolCalls, strips old images
  const sampleImg = { mimeType: 'image/jpeg', base64: 'AAAA' };
  const rawConv = [
    { role: 'tool', toolCallId: 'orphan', name: 'x', content: '{}' },
    { role: 'user', content: 'Old pic', images: [sampleImg] },
    {
      role: 'assistant',
      content: '',
      toolCalls: [{ id: 't1', name: 'get_app_context', args: {} }],
    },
    { role: 'tool', toolCallId: 't1', name: 'get_app_context', content: '{"ok":true}' },
    { role: 'assistant', content: 'Done 1' },
    { role: 'user', content: 'Mid pic', images: [sampleImg] },
    { role: 'assistant', content: 'Done 2' },
    { role: 'user', content: 'Fresh pic', images: [sampleImg] },
    { role: 'assistant', content: '', toolCalls: [{ id: 't2', name: 'inspect_visual', args: {} }] },
    { role: 'tool', toolCallId: 't2', name: 'inspect_visual', content: '{"ok":true}' },
  ];
  const trimmed = aiProviders.trimConversation(rawConv, {
    maxMessages: 6,
    keepImagesLastTurns: 1,
  });
  expect(trimmed[0].role).not.toBe('tool');
  // Every tool message must follow an assistant with toolCalls or another tool message.
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i].role === 'tool') {
      expect(i).toBeGreaterThan(0);
      expect(['assistant', 'tool']).toContain(trimmed[i - 1].role);
    }
  }
  const userWithImgs = trimmed.filter((m) => m.role === 'user' && Array.isArray(m.images));
  expect(userWithImgs).toHaveLength(1);
  expect(userWithImgs[0].content).toBe('Fresh pic');
});

test('ai-store: сохранение диалогов, переключение, истечение pending-карточек и долговременная память', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-ai-store-'));
  const filePath = path.join(tmpDir, 'ai-history.json');
  try {
    const store1 = createAiStore({ filePath });
    const t1 = store1.getActiveThread();
    t1.messages.push(
      { id: 'u1', role: 'user', text: 'Первый диалог про плагины', at: 1000 },
      {
        id: 'a1',
        role: 'assistant',
        text: 'Ок!',
        steps: [{ label: 'Читаю', status: 'done', durationMs: 42 }],
        confirmation: { id: 'c1', kind: 'plugin_install', status: 'pending', title: 'Установить' },
        at: 1001,
      },
    );
    store1.touchActiveThread();
    expect(store1.listThreadsSummary()[0].title).toBe('Первый диалог про плагины');

    const t2 = store1.createThread();
    t2.messages.push({ id: 'u2', role: 'user', text: 'Второй диалог', at: 2000 });
    store1.touchActiveThread();
    expect(store1.listThreadsSummary()).toHaveLength(2);

    expect(store1.saveMemory('Обращаться на ты', 'style').ok).toBe(true);
    expect(store1.saveMemory('Обращаться на ты', 'style').duplicate).toBe(true);
    expect(store1.saveMemory('Люблю ролики про кодинг', 'interests').ok).toBe(true);
    expect(store1.listMemories()).toHaveLength(2);

    // Reload from disk in a fresh store instance
    const store2 = createAiStore({ filePath });
    expect(store2.listThreadsSummary()).toHaveLength(2);
    expect(store2.getActiveThread().id).toBe(t2.id);
    const reloadedT1 = store2.switchThread(t1.id);
    expect(reloadedT1.messages[1].confirmation.status).toBe('expired');
    expect(store2.listMemories()).toHaveLength(2);
    expect(store2.deleteMemory('кодинг').ok).toBe(true);
    expect(store2.listMemories()).toHaveLength(1);
    expect(store2.deleteThread(t2.id)).toBe(true);
    expect(store2.listThreadsSummary()).toHaveLength(1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Окти 2.0 E2E: стриминг, зрение, память, слэш-команды, диалоги и сохранение после перезапуска', async () => {
  test.setTimeout(90_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-ai-v2-'));
  let receivedImagesCount = 0;
  let regenerateCalls = 0;
  let lastSystemPrompt = '';

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const bodyStr = Buffer.concat(chunks).toString('utf8');
      if (req.url === '/mock-feed') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          '<!doctype html><html><body style="background:#1c1b29;color:#fff;font-family:sans-serif;padding:40px"><h1>Mock Vision Feed</h1><p>Visible Demo Banner</p></body></html>',
        );
        return;
      }
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'octi-fast' }, { id: 'octi-pro' }] }));
        return;
      }
      if (req.url === '/v1/chat/completions') {
        const reqJson = JSON.parse(bodyStr || '{}');
        const msgs = reqJson.messages || [];
        const sysMsg = msgs.find((m) => m.role === 'system');
        if (sysMsg) lastSystemPrompt = String(sysMsg.content || '');
        const lastMsg = msgs[msgs.length - 1];

        for (const m of msgs) {
          if (Array.isArray(m.content)) {
            receivedImagesCount += m.content.filter((p) => p.type === 'image_url').length;
          }
        }

        const sendSse = (
          parts,
          usage = { prompt_tokens: 90, completion_tokens: 40, total_tokens: 130 },
        ) => {
          res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
          for (const part of parts) {
            res.write(`data: ${JSON.stringify(part)}\n\n`);
          }
          res.write(`data: ${JSON.stringify({ usage })}\n\n`);
          res.write('data: [DONE]\n\n');
          res.end();
        };

        const lastText =
          typeof lastMsg?.content === 'string'
            ? lastMsg.content
            : Array.isArray(lastMsg?.content)
              ? lastMsg.content.map((p) => p.text || '').join(' ')
              : '';

        if (
          lastMsg?.role === 'user' &&
          Array.isArray(lastMsg.content) &&
          lastMsg.content.some((p) => p.type === 'image_url')
        ) {
          sendSse([
            { choices: [{ delta: { content: 'Вижу кадр экрана! ' } }] },
            { choices: [{ delta: { content: 'Всё чётко распознано.' } }] },
          ]);
          return;
        }

        if (lastMsg?.role === 'user' && /посмотри экран/i.test(lastText)) {
          sendSse([
            {
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: 'call_vis',
                        function: { name: 'inspect_visual', arguments: '{"target":"viewport"}' },
                      },
                    ],
                  },
                },
              ],
            },
          ]);
          return;
        }

        if (lastMsg?.role === 'user' && /запомни/i.test(lastText)) {
          sendSse([
            {
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: 'call_mem',
                        function: {
                          name: 'agent_memory',
                          arguments: JSON.stringify({
                            action: 'save',
                            text: 'Предпочитаю краткие ответы',
                            category: 'style',
                          }),
                        },
                      },
                    ],
                  },
                },
              ],
            },
          ]);
          return;
        }

        if (lastMsg?.role === 'user' && /статистику просмотров/i.test(lastText)) {
          sendSse([
            {
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: 'call_stats',
                        function: {
                          name: 'watch_stats_and_downloads',
                          arguments: '{"action":"get_stats"}',
                        },
                      },
                    ],
                  },
                },
              ],
            },
          ]);
          return;
        }

        if (lastMsg?.role === 'tool') {
          const data = JSON.parse(lastMsg.content || '{}');
          if (data.memory?.text) {
            sendSse([{ choices: [{ delta: { content: `Запомнила: **${data.memory.text}**!` } }] }]);
            return;
          }
          if (data.summary) {
            sendSse([
              {
                choices: [
                  {
                    delta: {
                      content:
                        '| Период | Роликов |\n| --- | --- |\n| Сегодня | 0 |\n\n```js\nconsole.log("stats");\n```',
                    },
                  },
                ],
              },
            ]);
            return;
          }
        }

        regenerateCalls += 1;
        sendSse([
          {
            choices: [
              { delta: { content: `<think>hidden</think>Стрим-ответ #${regenerateCalls}` } },
            ],
          },
        ]);
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let app1;
  let app2;

  try {
    app1 = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: `${origin}/mock-feed`,
      },
    });
    await app1.firstWindow();
    const page = await waitForWindow(
      app1,
      (c) => c.url().startsWith('file://'),
      'полоса заголовка',
    );

    // Включаем Окти, настраиваем провайдер и персональные инструкции.
    await page.waitForLoadState('domcontentloaded');
    await page.evaluate(() => window.octo.cmd('panel'));
    await expect(page.locator('#panel')).toBeVisible();
    await page.click('[data-cat-head="experimental"]');
    await page.click('#rowAiAgent');
    await page.selectOption('#agentProviderSelect', 'custom');
    await page.fill('#agentBaseUrlInput', `${origin}/v1`);
    await page.locator('#agentBaseUrlInput').press('Enter');
    await page.fill('#agentApiKeyInput', 'sk-v2-test-1234');
    await page.click('#btnAgentKeySave');
    await page.click('#btnAgentFetchModels');
    await expect(page.locator('#agentModelsStatus')).toContainText('2');
    await page.fill('#agentCustomInstructions', 'Всегда отвечай бодро');
    await page.click('#btnAgentInstructionsSave');
    await page.click('#btnPanelClose');

    // Открываем Окти, проверяем быстрый выбор модели и широкий режим.
    await page.click('#btnAgent');
    await expect(page.locator('#agentPopover')).toBeVisible();
    await page.click('#btnAgentModelQuick');
    await expect(page.locator('#agentModelDropdown')).toBeVisible();
    await page.locator('[data-agent-quick-model="octi-pro"]').click();
    await expect(page.locator('#agentHeadModel')).toContainText('octi-pro');

    await page.click('#btnAgentExpand');
    await expect(page.locator('#popover')).toHaveClass(/is-wide/);

    // 1) Слэш-команда /stats + таблица + блок кода + телеметрия
    await page.fill('#agentInput', '/st');
    await expect(page.locator('#agentSlashMenu')).toBeVisible();
    await page.locator('[data-agent-slash-cmd="/stats"]').click();
    await expect(page.locator('#agentMessages table.agent-msg-table')).toBeVisible();
    await expect(page.locator('#agentMessages .agent-code-copy')).toBeVisible();
    await expect(page.locator('#agentMessages .agent-msg-telemetry').last()).toContainText('260');

    // 2) Зрение через инструмент inspect_visual
    await page.fill('#agentInput', 'Посмотри экран');
    await page.click('#btnAgentSend');
    await expect(page.locator('#agentMessages')).toContainText('Вижу кадр экрана!');
    expect(receivedImagesCount).toBeGreaterThan(0);

    // 3) Прикрепление кадра кнопкой в строке ввода
    await page.click('#btnAgentAttachFrame');
    await expect(page.locator('#agentAttachStrip .agent-attach-item')).toHaveCount(1);
    await page.fill('#agentInput', 'Опиши прикреплённый кадр');
    await page.click('#btnAgentSend');
    await expect(page.locator('#agentMessages .agent-msg-thumb')).toHaveCount(1);

    // 4) Долговременная память + отображение в шторке
    await page.fill('#agentInput', 'Запомни, что я люблю краткие ответы');
    await page.click('#btnAgentSend');
    await expect(page.locator('#agentMessages')).toContainText('Предпочитаю краткие ответы');
    expect(lastSystemPrompt).toContain('Всегда отвечай бодро');

    await page.click('#btnAgentThreads');
    await page.click('#agentTabMemory');
    await expect(page.locator('#agentMemoriesList')).toContainText('Предпочитаю краткие ответы');

    // 5) Новый диалог + стриминг + перегенерация
    await page.click('#btnAgentNew');
    await expect(page.locator('#agentEmpty')).toBeVisible();
    await page.fill('#agentInput', 'Привет стрим');
    await page.click('#btnAgentSend');
    await expect(page.locator('#agentMessages')).toContainText('Стрим-ответ #1');
    expect(await page.locator('#agentMessages').textContent()).not.toContain('hidden');

    await page.locator('[data-agent-regen-msg]').last().click();
    await expect(page.locator('#agentMessages')).toContainText('Стрим-ответ #2');

    await app1.close();
    app1 = null;

    // 6) Перезапуск с тем же userData — диалоги и память сохранились!
    app2 = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: `${origin}/mock-feed`,
      },
    });
    await app2.firstWindow();
    const page2 = await waitForWindow(
      app2,
      (c) => c.url().startsWith('file://'),
      'полоса заголовка 2',
    );
    await page2.click('#btnAgent');
    await expect(page2.locator('#agentMessages')).toContainText('Стрим-ответ #2');
    await page2.click('#btnAgentThreads');
    await expect(page2.locator('#agentThreadsList .agent-thread-row')).toHaveCount(2);
    await page2.click('#agentTabMemory');
    await expect(page2.locator('#agentMemoriesList')).toContainText('Предпочитаю краткие ответы');
  } finally {
    await app1?.close();
    await app2?.close();
    await new Promise((r) => server.close(r));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
