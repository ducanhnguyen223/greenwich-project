import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import { once } from 'node:events';
import { readFileSync, writeFileSync, mkdtempSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { execFileSync } from 'node:child_process';
import { createApp } from '../../src/app.ts';
import { PdfConversionError } from '../../src/pdf-converter.ts';
import { openBrowser, waitFor } from './chrome.mjs';

const facts = JSON.parse(readFileSync(new URL('../../examples/handover.valid.json', import.meta.url)));
let server, base, browser;
import {createHandoverReviewStore} from '../../src/handover-review.ts';
let clockOffset=0;
let pdfFailure=false;
before(async () => {
  server = createApp({reviewStore:createHandoverReviewStore({now:()=>Date.now()+clockOffset}),convertPdf:async()=>{
    if (pdfFailure) throw new PdfConversionError('pdf_unavailable');
    return Buffer.from('%PDF-1.7\nBROWSER TRANSPORT FIXTURE ONLY\n%%EOF');
  }}).listen(0, '127.0.0.1');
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
async function screenshot(name, selector) {
  if (!process.env.FORM_SCREENSHOT_DIR) return;
  await browser.evaluate('window.scrollTo(0,0)');
  const clip = selector ? await browser.evaluate(`(() => {const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.left+scrollX,y:r.top+scrollY,width:r.width,height:r.height,scale:1};})()`) : undefined;
  const shot = await browser.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, ...(clip ? {clip} : {}) });
  writeFileSync(process.env.FORM_SCREENSHOT_DIR + '/' + name + '.png', Buffer.from(shot.data, 'base64'));
}
async function enter() {
  await browser.send('Input.dispatchKeyEvent', {type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});
  await browser.send('Input.dispatchKeyEvent', {type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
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

test('reviews every API-validated fact before explicit confirmation, without changing input', async () => {
  await load();
  assert.equal(await browser.evaluate('Boolean(document.querySelector("#review") && !document.querySelector("#review").hidden)'), false);
  await submit();
  assert.equal(await browser.evaluate('Boolean(document.querySelector("#review") && !document.querySelector("#review").hidden)'), false);
  await fill();
  await set('document_number', '  DEMO-01  ');
  await set('purpose', '<img src=x onerror="window.injected=true">');
  await submit();
  assert.equal(await browser.evaluate('Boolean(document.querySelector("#review") && !document.querySelector("#review").hidden)'), true);
  assert.deepEqual(await browser.evaluate(`Object.fromEntries(Array.from(document.querySelectorAll('#review [data-field]'),
    element => [element.dataset.field, element.textContent]))`), {
    document_number: 'DEMO-01', handover_date: '2026-12-08', place: 'Phòng mẫu',
    handover_intent: 'Giao để quản lý/sử dụng; không thể hiện chuyển quyền sở hữu',
    purpose: '<img src=x onerror="window.injected=true">',
    responsibilities: 'Nội dung trách nhiệm giả do người nhập cung cấp',
    'delivering_party.name': 'Người giao giả', 'delivering_party.role': 'Nhân viên', 'delivering_party.organization': 'Đơn vị mẫu',
    'receiving_party.name': 'Người nhận giả', 'receiving_party.role': 'Nhân viên', 'receiving_party.organization': 'Đơn vị mẫu',
    'items.0.asset_id': 'TB-01', 'items.0.name': 'Laptop mẫu', 'items.0.serial': 'DEMO',
    'items.0.quantity': '1', 'items.0.unit': 'Chiếc', 'items.0.condition': 'Tốt',
  });
  assert.equal(await value('document_number'), '  DEMO-01  ');
  assert.equal(await browser.evaluate('document.querySelector("#review img") !== null || window.injected === true'), false);
  assert.equal(await browser.evaluate('document.querySelector("#review").dataset.state'), 'review');
  await browser.evaluate('document.querySelector("#confirm-facts").click()');
  assert.equal(await browser.evaluate('document.querySelector("#review").dataset.state'), 'confirmed');
  assert.match(await browser.evaluate('document.querySelector("#result").textContent'), /Đã xác nhận dữ kiện/);
  assert.equal(await browser.evaluate('document.querySelector("#confirm-facts").disabled'), true);
});

test('requires fresh validation and confirmation after edits, row changes, retries or reload', async () => {
  await load();
  await fill();
  await submit();
  await browser.evaluate('document.querySelector("#confirm-facts")?.click()');
  assert.equal(await browser.evaluate('document.querySelector("#review")?.dataset.state'), 'confirmed');
  await browser.evaluate('document.querySelector("#edit-facts").click()');
  assert.equal(await browser.evaluate('document.querySelector("#review").hidden'), true);
  assert.equal(await browser.evaluate('document.activeElement.name'), 'document_number');
  assert.equal(await value('document_number'), 'DEMO-01');
  await set('place', 'Phòng mẫu đã sửa');
  await submit();
  assert.equal(await browser.evaluate('document.querySelector("#review").dataset.state'), 'review');
  assert.equal(await browser.evaluate('document.querySelector("[data-field=place]").textContent'), 'Phòng mẫu đã sửa');
  await browser.evaluate('document.querySelector("#confirm-facts").click()');
  // A change event must invalidate confirmation, including select controls.
  await browser.evaluate(`const intent = document.getElementsByName('handover_intent')[0];
    intent.value = 'temporary_loan'; intent.dispatchEvent(new Event('change', {bubbles:true}));`);
  assert.equal(await browser.evaluate('document.querySelector("#review").hidden'), true);
  await submit();
  assert.equal(await browser.evaluate('document.querySelector("[data-field=handover_intent]").textContent'), 'Giao tạm thời; có thỏa thuận về thời hạn hoặc việc hoàn trả');
  await browser.evaluate('document.querySelector("#confirm-facts").click()');
  await set('items.0.quantity', '2');
  assert.equal(await browser.evaluate('document.querySelector("#review").hidden'), true);
  await submit();
  await browser.evaluate('document.querySelector("#confirm-facts").click()');
  await browser.evaluate('document.querySelector("#add-item").click()');
  assert.equal(await browser.evaluate('document.querySelector("#review").hidden'), true);
  await browser.evaluate('document.querySelectorAll("[data-remove-item]")[1].click()');
  await submit();
  await browser.evaluate('document.querySelector("#confirm-facts").click()');
  await browser.send('Network.enable');
  await browser.send('Network.emulateNetworkConditions', { offline:true, latency:0, downloadThroughput:-1, uploadThroughput:-1 });
  try {
    await submit();
    assert.equal(await browser.evaluate('document.querySelector("#review").hidden'), true);
    assert.match(await browser.evaluate('document.querySelector("#result").textContent'), /kết nối/);
  } finally {
    await browser.send('Network.emulateNetworkConditions', { offline:false, latency:0, downloadThroughput:-1, uploadThroughput:-1 });
  }
  await load();
  assert.equal(await browser.evaluate('document.querySelector("#review").hidden'), true);
  assert.equal(await value('document_number'), '');
});

test('cannot confirm an edited form using an older delayed response', async () => {
  await load();
  await fill();
  await browser.send('Fetch.enable', { patterns:[{urlPattern:'*/api/handovers/validate',requestStage:'Response'}] });
  try {
    const paused = browser.nextEvent('Fetch.requestPaused');
    await browser.evaluate('document.querySelector("form").requestSubmit()');
    assert.equal((await paused).responseStatusCode, 200);
    await set('receiving_party.name', 'Người nhận vừa sửa');
  } finally { await browser.send('Fetch.disable'); }
  await waitFor(browser, '!document.querySelector("button[type=submit]").disabled');
  assert.equal(await browser.evaluate('Boolean(document.querySelector("#review") && !document.querySelector("#review").hidden)'), false);
  await submit();
  assert.equal(await browser.evaluate('document.querySelector("#review")?.dataset.state'), 'review');
  assert.equal(await browser.evaluate('document.querySelector("[data-field=" + JSON.stringify("receiving_party.name") + "]").textContent'), 'Người nhận vừa sửa');
});

test('supports keyboard confirmation and a mobile review of multiple equipment rows', async () => {
  await load(390);
  await fill();
  await browser.evaluate('document.querySelector("#add-item").click()');
  for (const [key, val] of Object.entries(facts.items[0])) await set('items.1.' + key, key === 'asset_id' ? 'TB-02' : String(val));
  await set('handover_intent', 'ownership_transfer');
  await submit();
  assert.equal(await browser.evaluate('document.activeElement.id'), 'review-title');
  assert.equal(await browser.evaluate('document.querySelector("[data-field=" + JSON.stringify("items.1.asset_id") + "]")?.textContent'), 'TB-02');
  assert.equal(await browser.evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  assert.match(await browser.evaluate('document.querySelector("[data-field=handover_intent]").textContent'), /thỏa thuận về chuyển quyền sở hữu/);
  for (const type of ['keyDown','keyUp']) await browser.send('Input.dispatchKeyEvent', {type,key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  assert.equal(await browser.evaluate('document.activeElement.id'), 'edit-facts');
  for (const type of ['keyDown','keyUp']) await browser.send('Input.dispatchKeyEvent', {type,key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  assert.equal(await browser.evaluate('document.activeElement.id'), 'confirm-facts');
  await enter();
  assert.equal(await browser.evaluate('document.querySelector("#review").dataset.state'), 'confirmed');
  await screenshot('confirmation-mobile');
  await browser.evaluate('document.querySelector("[data-remove-item]").click()');
  assert.equal(await browser.evaluate('document.querySelector("#review").hidden'), true);
  assert.equal(await value('items.0.asset_id'), 'TB-02');
  await load();
  await fill();
  await submit();
  await screenshot('review-desktop');
  await browser.evaluate('document.querySelector("#confirm-facts").click()');
  await screenshot('confirmation-desktop');
});

test('keeps review available after native typing and Enter submission from a text field', async () => {
  await load();
  await fill();
  await set('document_number', '');
  await browser.evaluate('document.getElementsByName("document_number")[0].focus()');
  await browser.send('Input.insertText', {text:'DEMO-KEYBOARD'});
  await enter();
  await waitFor(browser, '!document.querySelector("button[type=submit]").disabled');
  assert.equal(await browser.evaluate('document.querySelector("#review").hidden'), false);
  assert.equal(await browser.evaluate('document.querySelector("#review").dataset.state'), 'review');
  assert.equal(await browser.evaluate('document.activeElement.id'), 'review-title');
  assert.equal(await value('document_number'), 'DEMO-KEYBOARD');
});

async function generateDraft() {
  await browser.evaluate('document.querySelector("#generate-draft").click()');
  await waitFor(browser, '!document.querySelector("#generate-draft").disabled');
}

async function readyDraft() {
  await load(); await fill(); await submit();
  await browser.evaluate('document.querySelector("#confirm-facts").click()');
  await generateDraft();
  assert.equal(await browser.evaluate('document.querySelector("#download-docx").disabled && document.querySelector("#download-pdf").disabled'),true);
}
async function readyWord(){
  await readyDraft();await acknowledgeDraft();
  assert.equal(await browser.evaluate('document.querySelector("#download-docx")?.disabled'), false);
}

async function acknowledgeDraft(){
  await browser.evaluate('document.querySelector("#acknowledge-draft").click()');
  await waitFor(browser,'!document.querySelector("#acknowledge-draft").disabled || document.querySelector("#draft-panel").dataset.contentReviewState==="self_acknowledged"');
}
const acknowledgedDigest=()=>browser.evaluate('document.querySelector("#draft-panel").dataset.reviewedDraftDigest');

test('expired review locks both downloads but keeps the draft for another review',async()=>{
  await readyWord();
  clockOffset=901000;
  try{
    await browser.evaluate('document.querySelector("#download-pdf").click()');
    await waitFor(browser,'!document.querySelector("#acknowledge-draft").disabled');
    assert.equal(await acknowledgedDigest(),undefined);
    assert.equal(await browser.evaluate('document.querySelector("#draft-panel").hidden'),false);
    assert.equal(await browser.evaluate('document.querySelector("#download-docx").disabled && document.querySelector("#download-pdf").disabled'),true);
    await acknowledgeDraft();
    assert.match(await acknowledgedDigest(),/^[a-f0-9]{64}$/);
    assert.equal(await browser.evaluate('document.querySelector("#download-pdf").disabled'),false);
  }finally{clockOffset=0;}
});

test('acknowledgement waits for the real API, keeps the draft on network failure and can retry',async()=>{
  await readyDraft();await browser.send('Network.enable');
  await browser.send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:-1,uploadThroughput:-1});
  try{
    await acknowledgeDraft();
    assert.equal(await acknowledgedDigest(),undefined);
    assert.match(await browser.evaluate('document.querySelector("#content-review-status").textContent'),/thử lại/);
    assert.equal(await browser.evaluate('document.querySelector("#draft-panel").hidden'),false);
  }finally{await browser.send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});}
  await browser.send('Fetch.enable',{patterns:[{urlPattern:'*/api/handovers/reviews',requestStage:'Request'}]});
  try{
    const paused=browser.nextEvent('Fetch.requestPaused');await browser.evaluate('document.querySelector("#acknowledge-draft").click()');
    const request=await paused;assert.equal(await acknowledgedDigest(),undefined);
    assert.equal(await browser.evaluate('document.querySelector("#draft-panel").dataset.contentReviewState'),'pending');
    const body=JSON.parse(request.request.postData);assert.equal(body.draft_digest,await browser.evaluate('document.querySelector("#draft-panel").dataset.draftDigest'));
    assert.deepEqual(Object.keys(body).sort(),['draft_digest','facts','facts_digest','template_version']);
    await browser.send('Fetch.continueRequest',{requestId:request.requestId});
    await waitFor(browser,'document.querySelector("#draft-panel").dataset.contentReviewState==="self_acknowledged"');
    assert.match(await acknowledgedDigest(),/^[a-f0-9]{64}$/);
  }finally{await browser.send('Fetch.disable');}
});

test('review JSON finishing after edits cannot acknowledge the old or a regenerated draft',async()=>{
  await readyDraft();
  await browser.evaluate(`(() => {
    window.oldReviewFinished=false;const fetch=window.fetch;
    window.fetch=async(...args)=>{
      const response=await fetch(...args);
      if(args[0]==='/api/handovers/reviews'){
        const json=response.json.bind(response);
        response.json=async()=>{const body=await json();await new Promise(r=>window.releaseReview=r);setTimeout(()=>window.oldReviewFinished=true,0);return body;};
      }
      return response;
    };
  })()`);
  await browser.evaluate('document.querySelector("#acknowledge-draft").click()');
  await waitFor(browser,'typeof window.releaseReview==="function"');
  assert.equal(await acknowledgedDigest(),undefined);
  await set('place','Đã sửa khi chờ receipt');
  await browser.evaluate('window.releaseReview()');await waitFor(browser,'window.oldReviewFinished');
  assert.equal(await acknowledgedDigest(),undefined);assert.equal(await browser.evaluate('document.querySelector("#draft-panel").hidden'),true);
  await submit();await browser.evaluate('document.querySelector("#confirm-facts").click()');await generateDraft();
  assert.equal(await acknowledgedDigest(),undefined);
  assert.equal(await browser.evaluate('document.querySelector("#draft-panel").dataset.contentReviewState'),'required');
});

test('server review mismatch forces revalidation without losing entered facts',async()=>{
  await readyDraft();await browser.send('Fetch.enable',{patterns:[{urlPattern:'*/api/handovers/reviews',requestStage:'Request'}]});
  try{
    const paused=browser.nextEvent('Fetch.requestPaused');await browser.evaluate('document.querySelector("#acknowledge-draft").click()');
    const request=await paused,body=JSON.parse(request.request.postData);body.draft_digest='0'.repeat(64);
    await browser.send('Fetch.continueRequest',{requestId:request.requestId,postData:Buffer.from(JSON.stringify(body)).toString('base64')});
    await waitFor(browser,'document.querySelector("#review").hidden');
    assert.equal(await acknowledgedDigest(),undefined);assert.equal(await value('place'),facts.place);
    assert.match(await browser.evaluate('document.querySelector("#result").textContent'),/tạo lại bản nháp/);
  }finally{await browser.send('Fetch.disable');}
});

for(const fault of ['truncated conflict','invalid UUID','unrepresentable expiry']){
  test('rejects review response fault: '+fault,async()=>{
    await readyDraft();
    await browser.send('Fetch.enable',{patterns:[{urlPattern:'*/api/handovers/reviews',requestStage:'Response'}]});
    try{
      const paused=browser.nextEvent('Fetch.requestPaused');
      await browser.evaluate('document.querySelector("#acknowledge-draft").click()');
      const response=await paused;
      const raw=await browser.send('Fetch.getResponseBody',{requestId:response.requestId});
      const body=JSON.parse(raw.base64Encoded?Buffer.from(raw.body,'base64').toString():raw.body);
      assert.equal(response.responseStatusCode,201);
      if(fault==='invalid UUID')body.review.id='-'.repeat(36);
      if(fault==='unrepresentable expiry')body.review.expires_at=Number.MAX_SAFE_INTEGER;
      await browser.send('Fetch.fulfillRequest',{requestId:response.requestId,
        responseCode:fault==='truncated conflict'?409:201,
        responseHeaders:[{name:'Content-Type',value:'application/json'}],
        body:Buffer.from(fault==='truncated conflict'?'{':JSON.stringify(body)).toString('base64')});
      await waitFor(browser,'!document.querySelector("#acknowledge-draft").disabled || document.querySelector("#draft-panel").hidden || document.querySelector("#draft-panel").dataset.contentReviewState==="self_acknowledged"');
      assert.equal(await acknowledgedDigest(),undefined);
      assert.equal(await value('place'),facts.place);
      if(fault==='truncated conflict'){
        assert.equal(await browser.evaluate('document.querySelector("#draft-panel").hidden'),true);
        assert.match(await browser.evaluate('document.querySelector("#result").textContent'),/tạo lại bản nháp/);
      }else{
        assert.equal(await browser.evaluate('document.querySelector("#draft-panel").hidden'),false);
        assert.match(await browser.evaluate('document.querySelector("#content-review-status").textContent'),/thử lại/);
      }
    }finally{await browser.send('Fetch.disable');}
  });
}

test('content acknowledgement requires a displayed draft, works by keyboard and never grants server approval',async()=>{
  await load();
  assert.equal(await browser.evaluate('document.querySelector("#acknowledge-draft")?.disabled'),true);
  await fill();await submit();await browser.evaluate('document.querySelector("#confirm-facts").click()');
  assert.equal(await browser.evaluate('document.querySelector("#acknowledge-draft").disabled'),true);
  assert.equal(await acknowledgedDigest(),undefined);
  await generateDraft();
  const digest=await browser.evaluate('document.querySelector("#draft-panel").dataset.draftDigest');
  assert.equal(await browser.evaluate('document.querySelector("#draft-panel").dataset.contentReviewState'),'required');
  await browser.evaluate('document.querySelector("#acknowledge-draft").focus()');await enter();
  await waitFor(browser,'document.querySelector("#draft-panel").dataset.contentReviewState==="self_acknowledged"');
  assert.equal(await acknowledgedDigest(),digest);
  assert.equal(await browser.evaluate('document.querySelector("#draft-panel").dataset.contentReviewState'),'self_acknowledged');
  assert.equal(await browser.evaluate('document.querySelector("#draft-panel").dataset.status'),'review_required');
  assert.equal(await browser.evaluate('document.activeElement.id'),'content-review-status');
  assert.match(await browser.evaluate('document.querySelector("#content-review-note").textContent'),/bộ nhớ.*server/i);
  assert.match(await browser.evaluate('document.querySelector("#content-review-status").textContent'),/server.*hết hạn/i);
  await screenshot('content-ack-desktop','#draft-panel');
  await downloadDirectory(async directory=>{
    await browser.send('Fetch.enable',{patterns:[{urlPattern:'*/api/handovers/docx',requestStage:'Request'}]});
    try {
      const paused=browser.nextEvent('Fetch.requestPaused');
      await browser.evaluate('document.querySelector("#download-docx").click()');
      const request=await paused,body=JSON.parse(request.request.postData);
      assert.deepEqual(Object.keys(body).sort(),['draft_digest','facts','facts_digest','template_version']);
      assert.equal(body.draft_digest,digest);
      await browser.send('Fetch.continueRequest',{requestId:request.requestId});
      await waitFor(browser,'!document.querySelector("#download-docx").disabled');await finishedWord(directory);
      assert.equal(await acknowledgedDigest(),digest);
    }finally{await browser.send('Fetch.disable');}
  });
});

test('content acknowledgement resets on edits, revalidation, regeneration and reload',async()=>{
  for(const mutate of [()=>set('purpose','Nội dung mới'),()=>set('handover_intent','temporary_loan'),
    ()=>browser.evaluate('document.querySelector("#add-item").click()'),
    ()=>browser.evaluate('document.querySelector("#edit-facts").click()'),submit,generateDraft]) {
    await readyDraft();await acknowledgeDraft();assert.match(await acknowledgedDigest(),/^[a-f0-9]{64}$/);
    await mutate();
    assert.equal(await acknowledgedDigest(),undefined);
    assert.equal(await browser.evaluate('document.querySelector("#content-review-status").textContent'),'');
  }
  await load(390);await fill();await submit();await browser.evaluate('document.querySelector("#confirm-facts").click()');
  await generateDraft();await acknowledgeDraft();await screenshot('content-ack-mobile','#draft-panel');
  assert.equal(await browser.evaluate('document.documentElement.scrollWidth <= innerWidth'),true);
  await load(390);
  assert.equal(await acknowledgedDigest(),undefined);
  assert.equal(await browser.evaluate('document.querySelector("#acknowledge-draft").disabled'),true);
});

test('a delayed regenerated draft cannot resurrect old content acknowledgement',async()=>{
  await readyDraft();await acknowledgeDraft();const old=await acknowledgedDigest();assert.match(old,/^[a-f0-9]{64}$/);
  await browser.evaluate(`(() => {
    window.oldDraftFinished=false;const nativeFetch=window.fetch;
    window.fetch=async(...args)=>{
      const response=await nativeFetch(...args);
      if(args[0]==='/api/handovers/drafts'){
        const json=response.json.bind(response);
        response.json=async()=>{try{return await json();}finally{setTimeout(()=>window.oldDraftFinished=true,0);}};
      }
      return response;
    };
  })()`);
  await browser.send('Fetch.enable',{patterns:[{urlPattern:'*/api/handovers/drafts',requestStage:'Response'}]});
  try {
    const paused=browser.nextEvent('Fetch.requestPaused');
    await browser.evaluate('document.querySelector("#generate-draft").click()');await paused;
    assert.equal(await acknowledgedDigest(),undefined);
    await browser.evaluate('document.querySelector("#acknowledge-draft").dispatchEvent(new Event("click"))');
    assert.equal(await acknowledgedDigest(),undefined);
    await set('place','Phòng mới sau response');
  }finally{await browser.send('Fetch.disable');}
  await waitFor(browser,'window.oldDraftFinished');
  assert.equal(await browser.evaluate('document.querySelector("#draft-panel").hidden'),true);
  assert.equal(await acknowledgedDigest(),undefined);
  await submit();await browser.evaluate('document.querySelector("#confirm-facts").click()');await generateDraft();
  const current=await browser.evaluate('document.querySelector("#draft-panel").dataset.draftDigest');assert.notEqual(current,old);
  assert.equal(await acknowledgedDigest(),undefined);await acknowledgeDraft();assert.equal(await acknowledgedDigest(),current);
});

test('shows content revision and invalidates Word/PDF when the requested revision is obsolete',async()=>{
  for(const format of ['docx','pdf']) {
    await readyDraft();
    const revision=await browser.evaluate('document.querySelector("#draft-panel").dataset.draftDigest');
    assert.equal(typeof revision,'string');assert.match(revision,/^[a-f0-9]{64}$/);
    assert((await browser.evaluate('document.querySelector("#draft-meta").textContent')).includes(revision.slice(0,12)));
    assert.equal(await browser.evaluate('document.querySelector("#draft-panel").dataset.status'),'review_required');
    await acknowledgeDraft();assert.equal(await acknowledgedDigest(),revision);
    if(format==='docx') await screenshot('draft-content-revision','#draft-panel');
    await browser.evaluate('window.badRevisionDownloads=0;HTMLAnchorElement.prototype.click=function(){window.badRevisionDownloads++;}');
    await browser.send('Fetch.enable',{patterns:[{urlPattern:'*/api/handovers/'+format,requestStage:'Request'}]});
    try {
      const paused=browser.nextEvent('Fetch.requestPaused');
      await browser.evaluate('document.querySelector("#download-'+format+'").click()');
      const request=await paused;const body=JSON.parse(request.request.postData);
      assert.equal(body.draft_digest,revision);
      body.draft_digest='0'.repeat(64);
      await browser.send('Fetch.continueRequest',{requestId:request.requestId,postData:Buffer.from(JSON.stringify(body)).toString('base64')});
      await waitFor(browser,'document.querySelector("#review").hidden');
      assert.equal(await browser.evaluate('document.querySelector("#draft-panel").dataset.draftDigest'),undefined);
      assert.equal(await acknowledgedDigest(),undefined);
      assert.match(await browser.evaluate('document.querySelector("#result").textContent'),/tạo lại bản nháp/);
      assert.equal(await browser.evaluate('window.badRevisionDownloads'),0);
      assert.equal(await value('place'),facts.place);
    } finally {await browser.send('Fetch.disable');}
  }
});

test('PDF button downloads the confirmed snapshot and preserves Word fallback on renderer failure',async()=>{
  await readyWord();
  assert.equal(await browser.evaluate('document.querySelector("#download-pdf")?.disabled'),false);
  await downloadDirectory(async directory=>{
    await browser.evaluate('document.querySelector("#download-pdf").click()');
    await waitFor(browser,'!document.querySelector("#download-pdf").disabled');
    const file=join(directory,'VanBanAI-Handover-Demo.pdf');
    for(let i=0;!existsSync(file)&&i<100;i++) await delay(50);
    assert.equal(readFileSync(file).subarray(0,5).toString(),'%PDF-');
    assert.match(await browser.evaluate('document.querySelector("#export-status").textContent'),/Đã gửi file PDF demo/);
    await screenshot('pdf-desktop','#draft-panel');
  });
  pdfFailure=true;
  try {
    await browser.evaluate('document.querySelector("#download-pdf").click()');
    await waitFor(browser,'!document.querySelector("#download-pdf").disabled');
    assert.match(await browser.evaluate('document.querySelector("#export-status").textContent'),/tải Word/);
    assert.equal(await browser.evaluate('document.querySelector("#draft-panel").hidden'),false);
    await downloadDirectory(async directory=>{await downloadWord();await finishedWord(directory);});
  } finally {pdfFailure=false;}
  await set('place','Đã đổi');
  assert.equal(await browser.evaluate('document.querySelector("#download-pdf").disabled'),true);
});

test('PDF response completing after edits cannot download or restore an old snapshot',async()=>{
  await readyWord();
  assert.equal(await browser.evaluate('document.querySelector("#download-pdf")?.disabled'),false);
  await browser.evaluate(`(() => {
    window.pdfClicks=0;window.pdfFinished=false;
    const click=HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click=function(){if(this.download.endsWith('.pdf'))window.pdfClicks++;else click.call(this);};
    const fetch=window.fetch;
    window.fetch=async(...args)=>{
      const response=await fetch(...args);
      if(args[0]!=='/api/handovers/pdf')return response;
      const blob=response.blob.bind(response);
      response.blob=async()=>{const bytes=await blob();await new Promise(r=>window.releasePdf=r);setTimeout(()=>window.pdfFinished=true,0);return bytes;};
      return response;
    };
  })()`);
  await downloadDirectory(async directory=>{
    await browser.evaluate('document.querySelector("#download-pdf").click()');
    await waitFor(browser,'typeof window.releasePdf==="function"');
    assert.equal(await browser.evaluate('document.querySelector("#download-docx").disabled'),true);
    await set('items.0.quantity','2');
    await browser.evaluate('window.releasePdf()');
    await waitFor(browser,'window.pdfFinished');
    assert.equal(await browser.evaluate('window.pdfClicks'),0);assert.deepEqual(readdirSync(directory),[]);
    assert.equal(await browser.evaluate('document.querySelector("#draft-panel").hidden'),true);
  });
});
async function downloadDirectory(run) {
  const directory = mkdtempSync(join(tmpdir(), 'vanban-word-download-'));
  try {
    await browser.send('Browser.setDownloadBehavior', {behavior:'allow',downloadPath:directory});
    await run(directory);
  } finally {
    await browser.send('Browser.setDownloadBehavior', {behavior:'deny'});
    rmSync(directory, {recursive:true,force:true});
  }
}
async function downloadWord() {
  await browser.evaluate('document.querySelector("#download-docx").click()');
  await waitFor(browser, '!document.querySelector("#download-docx").disabled');
}
async function finishedWord(directory) {
  const file = join(directory, 'VanBanAI-Handover-Demo.docx');
  for (let i=0; !existsSync(file) && i<100; i++) await delay(50);
  assert.equal(readFileSync(file).subarray(0,2).toString(), 'PK');
  execFileSync('unzip', ['-t',file]);
  return file;
}
async function observeWord(holdBody=false) {
  // Observe real fetch/body completion and native anchor clicks; no fake response.
  await browser.evaluate(`(() => {
    window.wordFinished=false; window.wordBodyStarted=false; window.wordClicks=0;
    const click=HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click=function(...args){if(this.download)window.wordClicks++;return Reflect.apply(click,this,args)};
    const nativeFetch=window.fetch;
    window.fetch=async(...args)=>{
      let response;
      try {response=await nativeFetch(...args);}
      catch(error) {if(args[0]==='/api/handovers/docx')window.wordFinished=true;throw error;}
      if(args[0]!=='/api/handovers/docx')return response;
      const blob=response.blob.bind(response);
      response.blob=async()=>{
        window.wordBodyStarted=true;
        const body=await blob();
        if(${holdBody})await new Promise(resolve=>window.releaseWordBody=resolve);
        setTimeout(()=>window.wordFinished=true,0);
        return body;
      };
      setTimeout(()=>{if(!window.wordBodyStarted)window.wordFinished=true},0);
      return response;
    };
  })()`);
}

test('downloads Word from the displayed draft and invalidates it after edits', async () => {
  await load();
  assert.equal(await browser.evaluate('document.querySelector("#download-docx")?.disabled'), true);
  await readyWord();
  const unicode = 'Tiếng Việt 😀 <A> & "B"\nDòng hai 𠀀';
  await set('purpose',unicode); await set('items.0.name','Thiết bị giả 😀 <&>');
  await submit(); await browser.evaluate('document.querySelector("#confirm-facts").click()'); await generateDraft();await acknowledgeDraft();
  await downloadDirectory(async directory => {
    await downloadWord();
    const file = await finishedWord(directory);
    const xml = execFileSync('unzip', ['-p',file,'word/document.xml'],{encoding:'utf8'});
    const parsed = await browser.evaluate(`(() => {
      const doc=new DOMParser().parseFromString(${JSON.stringify(xml)},'application/xml');
      return {error:doc.querySelector('parsererror')?.textContent||'',
        paragraphs:Array.from(doc.getElementsByTagNameNS('*','p'),p=>Array.from(p.getElementsByTagNameNS('*','r'),r=>
          Array.from(r.children,e=>e.localName==='br'?'\\n':e.localName==='t'?e.textContent:'').join('')).join(''))};
    })()`);
    assert.equal(parsed.error,'');
    assert(parsed.paragraphs.includes(unicode));
    assert(parsed.paragraphs.includes('Thiết bị giả 😀 <&>'));
    assert.equal(await browser.evaluate(`new DOMParser().parseFromString('<x>\\u0000</x>','application/xml').querySelector('parsererror') !== null`),true);
    assert.match(await browser.evaluate('document.querySelector("#export-status").textContent'), /Đã gửi file Word demo/);
    await screenshot('word-download', '#draft-panel');
  });
  await set('place', 'Phòng vừa đổi');
  assert.equal(await browser.evaluate('document.querySelector("#download-docx").disabled'), true);
  assert.equal(await browser.evaluate('document.querySelector("#draft-panel").hidden'), true);
});

test('does not download a delayed Word response after the facts change', async () => {
  await readyWord();
  await observeWord();
  await downloadDirectory(async directory => {
    await browser.send('Fetch.enable', {patterns:[{urlPattern:'*/api/handovers/docx',requestStage:'Response'}]});
    try {
      const paused = browser.nextEvent('Fetch.requestPaused');
      await browser.evaluate('document.querySelector("#download-docx").click()');
      assert.equal((await paused).responseStatusCode, 200);
      await set('items.0.quantity', '2');
    } finally { await browser.send('Fetch.disable'); }
    await waitFor(browser, 'window.wordFinished');
    assert.equal(await browser.evaluate('window.wordClicks'),0);
    assert.deepEqual(readdirSync(directory), []);
    assert.equal(await browser.evaluate('document.querySelector("#download-docx").disabled'), true);
    assert.doesNotMatch(await browser.evaluate('document.querySelector("#result").textContent'), /Đã gửi file/);
  });
});

test('does not download a Word body that finishes after revalidation', async () => {
  await readyWord(); await observeWord(true);
  await downloadDirectory(async directory => {
    await browser.evaluate('document.querySelector("#download-docx").click()');
    await waitFor(browser, 'typeof window.releaseWordBody === "function"');
    await submit();
    await browser.evaluate('window.releaseWordBody()');
    await waitFor(browser, 'window.wordFinished');
    assert.equal(await browser.evaluate('window.wordClicks'),0);
    assert.deepEqual(readdirSync(directory),[]);
    assert.equal(await browser.evaluate('document.querySelector("#download-docx").disabled'),true);
  });
});

test('retries Word after a network failure but rejects an obsolete preview', async () => {
  await readyWord();
  await browser.send('Network.enable');
  await browser.send('Network.emulateNetworkConditions', {offline:true,latency:0,downloadThroughput:-1,uploadThroughput:-1});
  try {
    await downloadWord();
    assert.match(await browser.evaluate('document.querySelector("#export-status").textContent'), /thử lại/);
    assert.equal(await browser.evaluate('document.querySelector("#draft-panel").hidden'), false);
  } finally { await browser.send('Network.emulateNetworkConditions', {offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1}); }
  await downloadDirectory(async directory => {
    await downloadWord();
    await finishedWord(directory);
  });
  await browser.send('Fetch.enable', {patterns:[{urlPattern:'*/api/handovers/docx',requestStage:'Request'}]});
  try {
    const paused = browser.nextEvent('Fetch.requestPaused');
    await browser.evaluate('document.querySelector("#download-docx").click()');
    const request = await paused;
    const body = JSON.parse(request.request.postData);
    body.template_version = 'obsolete-demo';
    await browser.send('Fetch.continueRequest', {requestId:request.requestId,postData:Buffer.from(JSON.stringify(body)).toString('base64')});
    await waitFor(browser, 'document.querySelector("#review").hidden');
    assert.equal(await browser.evaluate('document.querySelector("#draft-panel").hidden'), true);
    assert.match(await browser.evaluate('document.querySelector("#result").textContent'), /tạo lại bản nháp/);
    assert.equal(await value('place'), facts.place);
  } finally { await browser.send('Fetch.disable'); }
});

test('creates readable demo text and equipment table only after explicit confirmation', async () => {
  await load();
  assert.equal(await browser.evaluate('document.querySelector("#generate-draft")?.disabled'), true);
  await fill();
  await set('document_number', '  DEMO-01  ');
  await set('purpose', '<img src=x onerror="window.injected=true">');
  await submit();
  assert.equal(await browser.evaluate('document.querySelector("#generate-draft").disabled'), true);
  await browser.evaluate('document.querySelector("#confirm-facts").click()');
  await browser.evaluate('document.querySelector("#generate-draft").focus()');
  await enter();
  await waitFor(browser, '!document.querySelector("#generate-draft").disabled');
  assert.equal(await browser.evaluate('document.querySelector("#draft-panel").hidden'), false);
  assert.equal(await browser.evaluate('document.querySelector("#draft-panel").dataset.status'), 'review_required');
  assert.match(await browser.evaluate('document.querySelector("#result").textContent'), /Đã tạo bản nháp demo/);
  assert.equal(await browser.evaluate('document.querySelector("#draft-title").textContent'), 'Biên bản bàn giao thiết bị');
  assert.equal(await browser.evaluate('document.activeElement.id'), 'draft-title');
  assert.match(await browser.evaluate('document.querySelector("#draft-notice").textContent'), /DEMO.*chưa dùng AI/);
  assert.match(await browser.evaluate('document.querySelector("#draft-panel").dataset.factsDigest'), /^[a-f0-9]{64}$/);
  assert.deepEqual(await browser.evaluate('Array.from(document.querySelectorAll("#draft-content tbody td"),e=>e.textContent)'), ['TB-01','Laptop mẫu','DEMO','1','Chiếc','Tốt']);
  const paragraphs = await browser.evaluate('Array.from(document.querySelectorAll("#draft-content p"),e=>e.textContent)');
  assert.equal(paragraphs.filter(t=>t === '<img src=x onerror="window.injected=true">').length, 1);
  assert(paragraphs.includes('Số biên bản: DEMO-01'));
  assert.equal(await browser.evaluate('document.querySelector("#draft-content img") !== null || window.injected === true'), false);
  assert.equal(await value('document_number'), '  DEMO-01  ');
  await screenshot('draft-desktop', '#draft-panel');
  await set('purpose', facts.purpose);
  await submit();
  await browser.evaluate('document.querySelector("#confirm-facts").click()');
  await generateDraft();
  await screenshot('draft-desktop-demo', '#draft-panel');
  await set('items.0.quantity', '2');
  assert.equal(await browser.evaluate('document.querySelector("#draft-panel").hidden'), true);
  assert.equal(await browser.evaluate('document.querySelector("#draft-content").textContent'), '');
  assert.equal(await browser.evaluate('document.querySelector("#generate-draft").disabled'), true);
});

test('retains confirmed input on draft failure and retries into a mobile preview', async () => {
  await load(390);
  await fill();
  await submit();
  await browser.evaluate('document.querySelector("#confirm-facts").click()');
  await generateDraft();
  await browser.send('Network.enable');
  await browser.send('Network.emulateNetworkConditions', {offline:true,latency:0,downloadThroughput:-1,uploadThroughput:-1});
  try {
    await generateDraft();
    assert.equal(await browser.evaluate('document.querySelector("#draft-panel").hidden'), true);
    assert.match(await browser.evaluate('document.querySelector("#draft-status").textContent'), /thử lại/);
    assert.match(await browser.evaluate('document.querySelector("#result").textContent'), /Không tạo được bản nháp/);
    assert.equal(await value('responsibilities'), facts.responsibilities);
    assert.equal(await browser.evaluate('document.querySelector("#review").dataset.state'), 'confirmed');
  } finally { await browser.send('Network.emulateNetworkConditions', {offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1}); }
  await generateDraft();
  assert.equal(await browser.evaluate('document.querySelector("#draft-panel").hidden'), false);
  assert.equal(await browser.evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  assert.equal(await browser.evaluate('document.querySelectorAll("#draft-content thead th[scope=col]").length'), 6);
  await screenshot('draft-mobile', '#draft-panel');
});

test('discards a delayed draft after edits and builds only the newly confirmed facts', async () => {
  await load();
  await fill();
  await set('document_number', '  DEMO-01  ');
  await submit();
  await browser.evaluate('document.querySelector("#confirm-facts").click()');
  await browser.send('Fetch.enable', {patterns:[{urlPattern:'*/api/handovers/drafts',requestStage:'Response'}]});
  try {
    const paused = browser.nextEvent('Fetch.requestPaused');
    await browser.evaluate('document.querySelector("#generate-draft").click()');
    const response = await paused;
    assert.equal(response.responseStatusCode, 200);
    assert.equal(JSON.parse(response.request.postData).document_number, 'DEMO-01');
    await set('place', 'Phòng sau chỉnh sửa');
  } finally { await browser.send('Fetch.disable'); }
  await waitFor(browser, 'document.querySelector("#generate-draft").disabled');
  assert.equal(await browser.evaluate('document.querySelector("#draft-panel").hidden'), true);
  await submit();
  await browser.evaluate('document.querySelector("#confirm-facts").click()');
  await generateDraft();
  assert.match(await browser.evaluate('document.querySelector("#draft-content").textContent'), /Phòng sau chỉnh sửa/);
  assert.doesNotMatch(await browser.evaluate('document.querySelector("#draft-content").textContent'), /Địa điểm: Phòng mẫu/);
  await load();
  assert.equal(await browser.evaluate('document.querySelector("#draft-panel").hidden'), true);
});
