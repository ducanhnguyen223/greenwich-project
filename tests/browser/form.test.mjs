import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import { once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { createApp } from '../../src/app.ts';
import { openBrowser, waitFor } from './chrome.mjs';

const facts = JSON.parse(readFileSync(new URL('../../examples/handover.valid.json', import.meta.url)));
let server, base, browser;
before(async () => {
  server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port;
  browser = await openBrowser();
});
after(async () => {
  browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
});
async function load(width = 1280) {
  await browser.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
  await browser.send('Page.navigate', { url: base });
  await waitFor(browser, 'document.readyState === "complete"');
}
const value = name => browser.evaluate(`document.getElementsByName(${JSON.stringify(name)})[0]?.value`);
async function set(name, value) {
  await browser.evaluate(`(() => {
    const input = document.getElementsByName(${JSON.stringify(name)})[0];
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
}
async function fill() {
  for (const [key, val] of Object.entries(facts)) {
    if (key === 'items') {
      for (const [field, v] of Object.entries(val[0])) await set('items.0.' + field, String(v));
    } else if (typeof val === 'object') {
      for (const [field, v] of Object.entries(val)) await set(key + '.' + field, v);
    } else await set(key, val);
  }
}
async function submit() {
  await browser.evaluate('document.querySelector("form").requestSubmit()');
  await waitFor(browser, '!document.querySelector("button[type=submit]").disabled');
}
async function screenshot(name) {
  if (!process.env.FORM_SCREENSHOT_DIR) return;
  await browser.evaluate('window.scrollTo(0,0)');
  const shot = await browser.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  writeFileSync(process.env.FORM_SCREENSHOT_DIR + '/' + name + '.png', Buffer.from(shot.data, 'base64'));
}

test('starts empty, labels every field, and maps API errors without losing input', async () => {
  await load();
  assert.equal(await value('handover_intent'), '');
  assert.equal(await value('handover_date'), '');
  assert.equal(await browser.evaluate(`Array.from(document.querySelectorAll('input,select,textarea'))
    .every(input => input.labels.length > 0)`), true);
  await set('document_number', 'DEMO-KEEP');
  await submit();
  assert.equal(await value('document_number'), 'DEMO-KEEP');
  assert.equal(await browser.evaluate('document.getElementsByName("receiving_party.role")[0].getAttribute("aria-invalid")'), 'true');
  assert.match(await browser.evaluate('document.querySelector("#result").textContent'), /cần sửa/);
  await screenshot('form-errors');
  await browser.evaluate('document.querySelector("#error-list a").click()');
  assert.equal(await browser.evaluate('document.activeElement.name'), 'handover_date');
});

test('checks full facts, clears stale success on edit, and identifies duplicate equipment rows', async () => {
  await load();
  await fill();
  await submit();
  assert.match(await browser.evaluate('document.querySelector("#result").textContent'), /Dữ kiện hợp lệ/);
  await browser.evaluate('document.querySelector("#add-item").click()');
  assert.doesNotMatch(await browser.evaluate('document.querySelector("#result").textContent'), /Dữ kiện hợp lệ/);
  for (const [key, val] of Object.entries(facts.items[0])) await set('items.1.' + key, key === 'asset_id' ? 'tb-01' : String(val));
  await submit();
  assert.equal(await browser.evaluate('document.getElementsByName("items.1.asset_id")[0].getAttribute("aria-invalid")'), 'true');
  assert.equal(await value('items.1.asset_id'), 'tb-01');
  await set('items.1.asset_id', 'TB-02');
  await submit();
  assert.match(await browser.evaluate('document.querySelector("#result").textContent'), /Dữ kiện hợp lệ/);
  await browser.evaluate('document.querySelector("[data-remove-item]").click()');
  assert.equal(await value('items.0.asset_id'), 'TB-02');
  await submit();
  assert.match(await browser.evaluate('document.querySelector("#result").textContent'), /Dữ kiện hợp lệ/);
});

test('retains values after network failure and ignores a response for edited data', async () => {
  await load();
  await fill();
  await browser.send('Network.enable');
  await browser.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  try {
    await submit();
    assert.match(await browser.evaluate('document.querySelector("#result").textContent'), /kết nối/);
    assert.equal(await value('place'), facts.place);
  } finally {
    await browser.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  }
  await browser.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/handovers/validate', requestStage: 'Response' }] });
  // Pause the real response while the user changes the submitted form.
  const paused = browser.nextEvent('Fetch.requestPaused');
  await browser.evaluate('document.querySelector("form").requestSubmit()');
  const intercepted = await paused;
  assert.equal(intercepted.responseStatusCode, 200);
  await set('place', 'Địa điểm vừa sửa');
  await browser.send('Fetch.disable');
  await waitFor(browser, '!document.querySelector("button[type=submit]").disabled');
  assert.doesNotMatch(await browser.evaluate('document.querySelector("#result").textContent'), /Dữ kiện hợp lệ/);
  assert.equal(await value('place'), 'Địa điểm vừa sửa');
});

test('marks invalid quantity and treats entered markup as text, not executable HTML', async () => {
  await load();
  await fill();
  await set('place', '<img src=x onerror="window.injected=true">');
  for (const quantity of ['0', '1.5', '100001', '']) {
    await set('items.0.quantity', quantity);
    await submit();
    assert.equal(await value('items.0.quantity'), quantity);
    assert.equal(await browser.evaluate('document.getElementsByName("items.0.quantity")[0].getAttribute("aria-invalid")'), 'true');
  }
  await set('items.0.quantity', '1');
  await submit();
  assert.match(await browser.evaluate('document.querySelector("#result").textContent'), /Dữ kiện hợp lệ/);
  assert.equal(await browser.evaluate('window.injected === true || document.querySelector("article img") !== null'), false);
});

test('fits mobile without horizontal page scrolling and bounds equipment rows', async () => {
  await load(390);
  await fill();
  assert.match(await browser.evaluate('document.querySelector("#intent-description")?.textContent || ""'), /không thể hiện chuyển quyền sở hữu/);
  assert.equal(await browser.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true);
  await screenshot('form-mobile');
  await browser.evaluate('for(let i=0;i<35;i++) document.querySelector("#add-item").click()');
  assert.equal(await browser.evaluate('document.querySelectorAll("[data-item]").length'), 30);
  assert.equal(await browser.evaluate('document.querySelector("#add-item").disabled'), true);
  await browser.evaluate('for(let i=0;i<35;i++) document.querySelector("[data-remove-item]").click()');
  assert.equal(await browser.evaluate('document.querySelectorAll("[data-item]").length'), 1);
  assert.equal(await browser.evaluate('document.querySelector("[data-remove-item]").disabled'), true);
  await load();
  await fill();
  await submit();
  await screenshot('form-desktop');
});
