import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export async function openBrowser() {
  const executable = process.env.CHROME_BIN || (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');
  const profile = mkdtempSync(join(tmpdir(), 'vanban-form-test-'));
  const started = performance.now();
  const child = spawn(executable, ['--headless', '--no-first-run', '--disable-extensions',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let diagnostic = '';
  child.stderr.on('data', chunk => { diagnostic = (diagnostic + chunk).slice(-4000); });
  let startupError;
  child.on('error', error => { startupError = error; });
  const activePort = join(profile, 'DevToolsActivePort');
  for (let i = 0; !existsSync(activePort); i++) {
    // Hosted runners can take longer than a warm local browser; never retry a failed launch.
    if (startupError || child.exitCode !== null || i === 600) {
      child.kill();
      throw new Error('Chrome startup failed (exit ' + child.exitCode + '): ' +
        (diagnostic || 'No debugger port within 30 seconds; check CHROME_BIN.'), { cause: startupError });
    }
    await delay(50);
  }
  console.info('Chrome debugger ready in ' + Math.round(performance.now() - started) + ' ms');
  const port = readFileSync(activePort, 'utf8').split('\n')[0];
  const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  const socket = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  let id = 0;
  const pending = new Map();
  const events = new Map();
  socket.addEventListener('message', ({ data }) => {
    const result = JSON.parse(data);
    if (result.method && events.has(result.method)) events.get(result.method)(result.params);
    if (!pending.has(result.id)) return;
    const { resolve, reject, timer } = pending.get(result.id);
    clearTimeout(timer);
    pending.delete(result.id);
    if (result.error) reject(new Error(result.error.message));
    else resolve(result.result);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const requestId = ++id;
    const timer = setTimeout(() => {
      pending.delete(requestId);
      reject(new Error('CDP timeout: ' + method));
    }, 10000);
    pending.set(requestId, { resolve, reject, timer });
    socket.send(JSON.stringify({ id: requestId, method, params }));
  });
  await send('Page.enable');
  return {
    send,
    nextEvent(method) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { events.delete(method); reject(new Error('Event timeout: ' + method)); }, 10000);
        events.set(method, params => { clearTimeout(timer); events.delete(method); resolve(params); });
      });
    },
    async evaluate(expression) {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
      return result.result.value;
    },
    close() { socket.close(); child.kill(); },
  };
}

export async function waitFor(browser, expression) {
  for (let i = 0; i < 100; i++) {
    if (await browser.evaluate(expression)) return;
    await delay(50);
  }
  throw new Error('Browser condition timed out: ' + expression);
}
