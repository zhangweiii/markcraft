// Focused browser coverage for the AI panel; no real provider or build output needed.
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import assert from 'node:assert/strict';

const html = await readFile('src/static/viewer.html', 'utf8');
const start = html.indexOf('      <div class="panel-pane" data-ppane="agent"');
const pane = html.slice(start, html.indexOf('\n    </aside>', start));
const js = await build({ stdin: { contents: `
  import { AgentPanel } from './src/viewer/agent.js';
  import { setLanguage, localize } from './src/shared/i18n.js';
  import * as llm from './src/shared/llm.js';
  setLanguage('zh');
  window.doc = { text: '# Example\\nOriginal text.', name: 'example.md', path: 'example.md', key: 'one' };
  window.applied = [];
  window.panel = new AgentPanel({ el: document.querySelector('#agent-pane'), getDoc: () => ({ ...window.doc }),
    onApply: async (text, save) => { window.applied.push({ text, save }); window.doc.text = text; },
    openSettings: () => {}, toast: () => {} });
  window.llm = llm;
  window.panel.el.hidden = false;
  window.panel.refresh();
  localize();
`, resolveDir: process.cwd() }, bundle: true, write: false, format: 'esm' });
const css = await build({ entryPoints: ['src/viewer/style.css'], bundle: true, write: false, loader: { '.woff2': 'dataurl', '.woff': 'dataurl', '.ttf': 'dataurl' } });
const server = http.createServer((req, res) => {
  res.setHeader('content-type', req.url === '/app.js' ? 'text/javascript' : 'text/html');
  res.end(req.url === '/app.js' ? js.outputFiles[0].text : `<html><head><style>${css.outputFiles[0].text}</style></head><body><aside id="panel" style="width:340px;height:900px">${pane}</aside><script type="module" src="/app.js"></script></body></html>`);
}).listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.CHANNEL ? { channel: process.env.CHANNEL } : {}) });
  const page = await browser.newPage({ viewport: { width: 400, height: 1000 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let mode = 'success';
  await page.route('**/chat/completions', async (route) => {
    if (mode === 'wait') return;
    if (mode === 'error') return route.fulfill({ status: 401, body: '{}' });
    const body = route.request().postDataJSON();
    const user = body.messages[1].content;
    const tag = /<(document-[a-f0-9]+)>/.exec(user)[1];
    const original = user.split(`<${tag}>\n`)[1].split(`\n</${tag}>`)[0];
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: `<${tag}>\n${original}\nAdded line.\n</${tag}><summary>Added a line.</summary>` }, finish_reason: 'stop' }] }) });
  });
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.waitForFunction(() => !!window.panel);
  const run = page.locator('[data-act="agent-run"]');
  assert.equal(await run.isDisabled(), true);
  assert.equal(await page.locator('[data-act="agent-config"]').isVisible(), true);
  await page.evaluate(() => {
    llm.setProvider({ format: 'openai', baseUrl: 'https://mock.example/v1', model: 'mock', apiKey: 'test' });
    panel.refresh();
  });
  assert.equal(await run.isDisabled(), true);
  await page.click('[data-task="polish"]');
  assert.match(await page.locator('#agent-prompt').inputValue(), /润色/);
  assert.match(await page.evaluate(() => panel.fullPrompt()), /Original text/);
  await run.click();
  await page.waitForSelector('#agent-result:not([hidden]) .diff');
  assert.equal(await run.isDisabled(), true);
  assert.equal(await page.evaluate(() => applied.length), 0);
  await page.evaluate(() => { doc.key = 'two'; });
  await page.click('[data-act="apply"]');
  assert.equal(await page.evaluate(() => applied.length), 0);
  assert.match(await page.locator('#agent-status').textContent(), /文档已变化/);
  await page.click('[data-act="discard"]');
  await run.click();
  await page.waitForSelector('#agent-result:not([hidden]) .diff');
  await page.click('[data-act="apply"]');
  assert.equal(await page.evaluate(() => applied.length), 1);
  assert.match(await page.evaluate(() => doc.text), /Added line/);
  mode = 'error';
  await run.click();
  await page.waitForFunction(() => document.querySelector('#agent-status').textContent.includes('生成失败'));
  assert.equal(await run.isEnabled(), true);
  mode = 'wait';
  await run.click();
  assert.equal(await page.locator('#agent-prompt').isDisabled(), true);
  await page.click('[data-act="agent-stop"]');
  await page.waitForFunction(() => document.querySelector('#agent-status').textContent.includes('已停止'));
  assert.equal(await run.isEnabled(), true);
  assert.equal(await page.locator('#agent-prompt').isEnabled(), true);
  mode = 'success';
  await run.click();
  await page.waitForSelector('#agent-result:not([hidden]) .diff');
  assert.equal(await page.evaluate(() => {
    const el = document.querySelector('#agent-pane');
    return el.scrollWidth <= el.clientWidth;
  }), true);
  await page.screenshot({ path: '/tmp/markcraft-agent.png', fullPage: true });
  await page.click('[data-act="apply-save"]');
  assert.equal(await page.evaluate(() => applied.at(-1).save), true);
  assert.deepEqual(errors, []);
  console.log('AI panel: setup, quick tasks, copy context, preview, stale document, apply, error, stop, retry, save and layout passed.');
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
}
