'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');
const aiProviders = require('../src/main/ai-providers');
const aiPluginCheck = require('../src/main/ai-plugin-check');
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
