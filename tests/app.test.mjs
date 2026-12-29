import {reviewHeader} from './review-header.mjs';
import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { createApp } from '../src/app.ts';
import { ProviderError } from '../src/ai/provider.ts';
import { buildHandoverDraft } from '../src/handover-draft.ts';
import { createHash } from 'node:crypto';

const facts = () => JSON.parse(readFileSync(new URL('../examples/handover.valid.json', import.meta.url)));
let server, base;
before(async () => {
  server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port;
});
after(async () => { if (server) await new Promise(resolve => server.close(resolve)); });
const post = (body, headers = {}) => fetch(base + '/api/handovers/validate', {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body,
});
async function failure(response, status, code) {
  assert.equal(response.status, status);
  assert.match(response.headers.get('content-type'), /application\/json/);
  const data = await response.json();
  assert.equal(data.success, false);
  assert.equal(data.errors[0].code, code);
  assert.equal(Object.hasOwn(data, 'data'), false);
  return data;
}

test('serves local health without framework identity or cacheable responses', async () => {
  const res = await fetch(base + '/api/health');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'ok', service: 'handover-validation', mode: 'local' });
  assert.equal(res.headers.get('x-powered-by'), null);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});

test('prompt examples enter ordinary intake without template IDs or export privileges', async () => {
  const res = await fetch(base + '/document-prompts.json');
  assert.equal(res.status, 200);
  const examples = await res.json();
  assert.equal(new Set(examples.map(e => e.title)).size, examples.length);
  for (const {title, prompt, hint, ...extra} of examples) {
    assert.deepEqual(extra, {});
    assert.ok(title.trim() && hint.trim() && prompt.trim());
    const response = await fetch(base + '/api/intake', {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({prompt}),
    });
    assert.equal(response.status, 200, title);
    const view = await response.json();
    assert.equal(view.request_digest, undefined);
    if (title === 'Biên bản bàn giao thiết bị') {
      assert.equal(view.status, 'needs_input');
      continue;
    }
    assert.equal(view.next, 'confirm', title);
    assert.equal(view.title, title === 'Đơn xin nghỉ phép' ? 'Xin nghỉ phép' : title);
    assert.deepEqual(view.context.turns, [prompt]);
    assert.equal(view.plan.sourceRequired, title === 'Hợp đồng thuê nhà', title);
    assert.ok(view.plan.exportBlocks.length);
  }
  assert.ok(examples.some(e => e.title === 'Thư mời họp'));
});

test('accepts real JSON facts over HTTP and returns trimmed validated data', async () => {
  const input = facts();
  input.place = '  Phòng mẫu  ';
  const res = await post(JSON.stringify(input));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.success, true);
  assert.deepEqual(body.data, { ...input, place: 'Phòng mẫu' });
});

test('agreement validation is local, does not infer VAT and cannot validate handovers', async () => {
  const input = JSON.parse(readFileSync(new URL('../examples/agreement.valid.json', import.meta.url)));
  const validate = (data, headers={}) => fetch(base + '/api/agreements/validate', {
    method:'POST', headers:{'Content-Type':'application/json', ...headers}, body:JSON.stringify(data),
  });
  const ok = await validate(input);
  assert.equal(ok.status,200);
  assert.deepEqual(await ok.json(),{success:true,data:input});
  delete input.fee.vat_treatment;
  const missing = await failure(await validate(input),422,'required');
  assert.deepEqual(missing.errors[0].path,['fee','vat_treatment']);
  assert.match(missing.errors[0].message,/thuế/);
  assert.equal((await validate(facts())).status,422);
  assert.equal((await post(JSON.stringify(input))).status,422);
  await failure(await validate(input,{'Content-Type':'text/plain'}),415,'unsupported_media_type');
  await failure(await validate(input,{Origin:'https://example.invalid'}),403,'forbidden_origin');
});

test('agreement preview is only for the facts explicitly confirmed', async () => {
  const facts=JSON.parse(readFileSync(new URL('../examples/agreement.valid.json',import.meta.url)));
  const send=data=>fetch(base+'/api/agreements/drafts',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(data)});
  const valid=await (await sendAgreement(facts)).json();
  const facts_digest=createHash('sha256').update(JSON.stringify(valid.data)).digest('hex');
  const preview=await send({facts,facts_digest});
  assert.equal(preview.status,200);
  assert.equal((await preview.json()).draft.facts_digest,facts_digest);
  assert.equal((await send({facts:{...facts,scope:'Phạm vi khác'},facts_digest})).status,409);
  assert.equal((await send({})).status,422);
  function sendAgreement(input) {
    return fetch(base+'/api/agreements/validate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
  }
});

test('intake checks size and field paths before calling AI and reports safe provider errors', async t => {
  let calls = 0, problem;
  const intakeProvider = { async generate() {
    calls++;
    if (problem) throw problem;
    return 'PRIVATE-FIXTURE';
  } };
  const app = createApp({ intakeProvider }).listen(0, '127.0.0.1');
  t.after(() => app.close());
  await once(app, 'listening');
  const send = body => fetch('http://127.0.0.1:' + app.address().port + '/api/intake', {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)
  });
  await failure(await send({prompt:'á'.repeat(52000)}), 413, 'payload_too_large');
  for (const body of [{prompt:'x'.repeat(8001)}, {answers:{},field:'place',answer:'x'.repeat(2001)},
    {answers:{}, field:'../document', message:'Test'}])
    assert.equal((await send(body)).status, 422);
  assert.equal(calls, 0);

  for (const [error, status, code] of [
    [new ProviderError('timeout'), 504, 'provider_timeout'],
    [new ProviderError('preview_limit'), 503, 'preview_limit'],
    [new ProviderError('authentication'), 503, 'provider_unavailable'],
    [new ProviderError('rate_limit'), 503, 'provider_unavailable'],
    [null, 502, 'provider_invalid_response'],
    [new Error('PRIVATE-FIXTURE'), 500, 'internal_error']
  ]) {
    problem = error;
    const before = calls;
    const result = await failure(await send({prompt:'Bàn giao máy PRIVATE-FIXTURE'}), status, code);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE-FIXTURE|authentication|rate_limit|stack/);
    assert.equal(calls, before + 1);
  }
});

test('returns 422 field feedback for missing facts and does not create defaults', async () => {
  const data = await failure(await post('{}'), 422, 'required');
  assert(data.errors.some(e => e.path.join('.') === 'handover_intent'));
});

test('retains calendar and duplicate-row feedback through the HTTP adapter', async () => {
  const input = facts();
  input.handover_date = '2026-04-31';
  input.items.push({ ...input.items[0], asset_id: 'tb-01' });
  const data = await failure(await post(JSON.stringify(input)), 422, 'invalid_date');
  assert(data.errors.some(e => e.code === 'duplicate_asset_id' && e.path.join('.') === 'items.1.asset_id'));
});

test('returns generic JSON for malformed JSON without echoing its contents or stack', async () => {
  const data = await failure(await post('{"private":"PRIVATE-FIXTURE",'), 400, 'invalid_json');
  assert.equal(JSON.stringify(data).includes('PRIVATE-FIXTURE'), false);
  assert.equal(JSON.stringify(data).includes('SyntaxError'), false);
});

test('passes valid JSON primitives to validation instead of calling them malformed JSON', async () => {
  for (const value of ['null', '[]', '42', '"text"']) {
    await failure(await post(value), 422, 'invalid_type');
  }
});

test('bounds the body size and refuses non-JSON content types', async () => {
  await failure(await post(JSON.stringify({ value: 'x'.repeat(103000) })), 413, 'payload_too_large');
  await failure(await post('{}', { 'Content-Type': 'text/plain' }), 415, 'unsupported_media_type');
});

test('refuses compressed bodies and unsupported charsets without parser details', async () => {
  await failure(await post('{}', { 'Content-Encoding': 'gzip' }), 415, 'unsupported_media_type');
  await failure(await post('{}', { 'Content-Type': 'application/json; charset=iso-8859-1' }),
    415, 'unsupported_media_type');
});

test('refuses production mode because this local adapter has no authentication', () => {
  const previous = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    assert.throws(() => createApp(), /chỉ dành cho demo local/);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});

test('rejects foreign Host and Origin without granting cross-origin access', async () => {
  // Native HTTP is required: fetch may replace a supplied Host header.
  const foreignHost = await new Promise((resolve, reject) => {
    const req = request(base + '/api/handovers/validate', {
      method: 'POST', headers: { Host: 'attacker.invalid', 'Content-Type': 'application/json' },
    }, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve(new Response(body, { status: res.statusCode, headers: res.headers })));
    });
    req.on('error', reject);
    req.end('{}');
  });
  await failure(foreignHost, 403, 'forbidden_host');
  const res = await post('{}', { Origin: 'https://attacker.invalid' });
  assert.equal(res.headers.get('access-control-allow-origin'), null);
  await failure(res, 403, 'forbidden_origin');
  await failure(await post('{}', { Origin: base }), 422, 'required');
});

test('returns JSON 404 for unknown paths and does not expose prototype endpoints', async () => {
  await failure(await fetch(base + '/api/drafts'), 404, 'not_found');
});

test('serves the input page and assets but never repository files', async () => {
  const page = await fetch(base + '/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  for (const asset of ['form.js', 'style.css']) {
    assert.equal((await fetch(base + '/' + asset)).status, 200);
  }
  for (const path of ['package.json', 'src/app.ts', '.env', '.git/config']) {
    assert.equal((await fetch(base + '/' + path)).status, 404);
  }
});

test('conversation previews bind the formal layout, all rows and review to one snapshot',async()=>{
  const input=facts();
  input.items.push({...input.items[0],asset_id:'TB-02',serial:'T2'});
  const send=(path,body)=>fetch(base+'/api/handovers/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const {draft}=await (await send('drafts?layout=formal',input)).json();
  assert.equal(draft.formal?.number,'Số: DEMO-01');
  assert.deepEqual(draft.formal.signatures.map(s=>s[2]),[input.delivering_party.name,input.receiving_party.name]);
  assert.equal(draft.blocks.find(b=>b.kind==='table').rows[1][2],'TB-02');
  assert.doesNotMatch(JSON.stringify(draft),/cam kết bảo hành|chưa dùng AI/);
  const {template_version,facts_digest,draft_digest}=draft;
  const snapshot={facts:input,template_version,facts_digest,draft_digest};
  assert.equal((await send('reviews',snapshot)).status,201);
  assert.equal((await send('reviews',{...snapshot,template_version:'handover-demo-v1'})).status,409);
});

test('builds a stateless demo draft through HTTP using validated facts', async () => {
  const res = await fetch(base + '/api/handovers/drafts', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(facts())});
  assert.equal(res.status, 200);
  const result = await res.json();
  assert.equal(result.success, true);
  assert.equal(result.draft.status, 'review_required');
  assert.equal(result.draft.mode, 'demo');
  assert.equal(result.draft.blocks.find(b => b.kind === 'table').rows[0][0], 'TB-01');
  assert.equal((await fetch(base + '/api/handovers/drafts')).status, 404);
});

test('draft endpoint preserves validation, media, body-size and local-Origin boundaries', async () => {
  const draft = (body, headers={}) => fetch(base + '/api/handovers/drafts', {method:'POST',headers:{'Content-Type':'application/json',...headers},body});
  await failure(await draft('{}'), 422, 'required');
  await failure(await draft('{'), 400, 'invalid_json');
  await failure(await draft('{}', {'Content-Type':'text/plain'}), 415, 'unsupported_media_type');
  await failure(await draft('{}', {Origin:'https://attacker.invalid'}), 403, 'forbidden_origin');
  await failure(await draft(JSON.stringify({value:'x'.repeat(103000)})), 413, 'payload_too_large');
});

test('downloads Word only for the matching validated demo draft', async () => {
  const input = facts(); const draft = buildHandoverDraft(input).draft;
  const body = {facts:input,facts_digest:draft.facts_digest,template_version:draft.template_version,draft_digest:draft.draft_digest};
  const review=await reviewHeader(base,body);
  const send = (data, headers={}) => fetch(base+'/api/handovers/docx', {method:'POST',headers:{'Content-Type':'application/json',...review,...headers},body:JSON.stringify(data)});
  const res = await send(body);
  assert.equal(res.status,200);
  assert.equal(res.headers.get('content-type'),'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.match(res.headers.get('content-disposition'), /attachment; filename="VanBanAI-Handover-Demo.docx"/);
  assert.equal(Buffer.from(await res.arrayBuffer()).subarray(0,2).toString(),'PK');
  await failure(await send({...body,facts_digest:'0'.repeat(64)}),409,'draft_mismatch');
  await failure(await send({...body,facts:{}}),422,'required');
  await failure(await send({}),400,'invalid_export_request');
  await failure(await send(body,{Origin:'https://attacker.invalid'}),403,'forbidden_origin');
});

test('rejects XML-unsafe facts consistently before confirmation, drafting and export', async () => {
  const input=facts(); input.purpose='Trước\u0000sau'; input.items[0].serial='X\uD800Y';
  for (const route of ['validate','drafts','docx']) {
    const body=route==='docx'?{facts:input,facts_digest:'0'.repeat(64),template_version:'handover-demo-v1',draft_digest:'0'.repeat(64)}:input;
    const response=await fetch(base+'/api/handovers/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-Review-Id':'00000000-0000-4000-8000-000000000000'},body:JSON.stringify(body)});
    assert.equal(response.status,422);
    const json=await response.json();
    assert.deepEqual(json.errors.map(e=>({code:e.code,path:e.path})),[
      {code:'invalid_text',path:['purpose']},{code:'invalid_text',path:['items',0,'serial']},
    ]);
    assert.equal(Object.hasOwn(json,'draft'),false);
  }
});
