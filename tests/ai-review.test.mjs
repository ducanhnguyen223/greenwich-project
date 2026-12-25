import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createInspectionReview, previewInspection, reviewSupplement } from '../src/ai/review.ts';
import { buildHandoverDraft, draftContentDigest } from '../src/handover-draft.ts';
import { validateHandoverSnapshot } from '../src/handover-snapshot.ts';

const facts=JSON.parse(readFileSync(new URL('../examples/handover.valid.json',import.meta.url)));
const topic='lịch sử chỉnh sửa biên bản';
const quote='Mỗi lần chỉnh sửa biên bản tạo một phiên bản mới để truy lại bản trước.';
const clause={text:quote,fact:'handover_intent',evidence:'history:1'};
const fake=(changes={})=>({generate:async()=>JSON.stringify({clauses:[clause],questions:[],suggestions:[],...changes})});
const check=(text,input=facts)=>reviewSupplement(input,topic,fake({clauses:[{...clause,text}]}));

const line = 'Tại thời điểm kiểm tra, tình trạng của {device} được ghi nhận là {condition}. Ghi nhận này không phải là cam kết bảo hành.';
const inspect = (text, evidence = 'inspection:1') => fake({clauses:[{...clause, text, evidence}]});
const base = buildHandoverDraft(facts).draft;

test('both document paths preserve confirmed time, parties, equipment details and distribution',async()=>{
  const extra = {...facts,handover_time:'08:05',copies:3,copies_delivering:1,copies_receiving:2,
    items:[{...facts.items[0],accessories:'01 bộ sạc',appearance:'Vết xước ở góc trái'}],
    delivering_party:{...facts.delivering_party,address:'Địa chỉ mẫu',authority:'Ủy quyền thử',registration:'DN-MAU'}};
  const plain = buildHandoverDraft(extra);
  assert.equal(plain.success,true);
  const ai = await previewInspection(extra,plain.draft.facts_digest,inspect(line));
  for(const draft of [plain.draft,ai.draft]) {
    const text=draft.blocks.map(b=>b.text).join('\n');
    for(const part of ['08 giờ 05 phút','Địa chỉ mẫu','Ủy quyền thử','DN-MAU','01 bộ sạc','Vết xước ở góc trái',
      '3 bản, bên giao giữ 1 bản, bên nhận giữ 2 bản']) assert.ok(text.includes(part),part);
  }
  for(const patch of [{copies:4},{copies_receiving:undefined},{copies:1.5},{copies_delivering:-1},{handover_time:'24:00'}])
    assert.equal(buildHandoverDraft({...extra,...patch}).success,false);
  assert.equal((await previewInspection({...extra,handover_time:'09:05'},plain.draft.facts_digest,inspect(line))).status,'needs_confirmation');
});

test('a postponement is not a return, even with decomposed accents', async () => {
  const never = { generate: async () => assert.fail('wrong topic reached provider') };
  for (const q of ['hoãn trả thiết bị', 'HOÃN TRẢ THIẾT BỊ'.normalize('NFD'), 'hoan tra thiet bi']) {
    assert.equal((await reviewSupplement({...facts,handover_intent:'temporary_loan'},q,never)).status,'no_evidence');
  }
});

test('conflicting scope or warranty requires clarification before drafting', async () => {
  const never = {generate: async () => assert.fail('unresolved facts')};
  for (const [handover_intent, responsibilities] of [
    ['internal_use','Biên bản này ghi nhận việc chuyển quyền sở hữu thiết bị.'],
    ['temporary_loan','Đã kiểm tra. Bên giao chuyển giao quyền sở hữu cho bên nhận.'],
    ['ownership_transfer','Không chuyển quyền sở hữu.'],
    ['internal_use','Việc ghi nhận tình trạng khi kiểm tra là cam kết bảo hành.']
  ]) {
    const input = {...facts, handover_intent, responsibilities};
    const result = buildHandoverDraft(input);
    assert.equal(result.success, false);
    assert.deepEqual(result.errors[0].path, ['responsibilities']);
    assert.equal((await previewInspection(input, base.facts_digest, never)).status,'needs_input');
  }
  for (const purpose of ['Không chuyển quyền sở hữu.', 'Giao để sử dụng, không chuyển quyền sở hữu.', 'Bảo hành theo hợp đồng riêng.'])
    assert.ok(buildHandoverDraft({...facts, purpose}).success);
});

test('duplicate checks cover sentences, lines and equivalent disclaimers', async () => {
  for (const sep of ['. ','; ','\n']) {
    const prefix = 'Kiểm tra phụ kiện' + sep;
    const input = {...facts, responsibilities:prefix+'Việc ghi nhận tình trạng khi kiểm tra không cấu thành cam kết bảo hành.'};
    assert.equal((await previewInspection(input, buildHandoverDraft(input).draft.facts_digest, inspect(line))).status,'blocked');
    assert.equal((await check(quote, {...facts,purpose:prefix+quote})).reason,'duplicate');
  }
});

test('acknowledgement binds the displayed draft, source and revision, not just its digest', async () => {
  const session = createInspectionReview(inspect(line));
  const first = await session.generate(facts, base.facts_digest);
  assert.equal(session.isAcknowledged(first), false);
  assert.equal(session.acknowledge(structuredClone(first)), true);
  for (const edit of [
    p => { p.draft.blocks.at(-1).text += ' Thêm phí.'; },
    p => { p.evidence.quote = 'Khác'; },
    p => { p.paragraph = 'Khác'; }
  ]) {
    const changed = structuredClone(first);
    edit(changed);
    assert.equal(session.isAcknowledged(changed), false);
    assert.equal(session.acknowledge(changed), false);
  }
  assert.equal(session.isAcknowledged(first), true);
  session.invalidate();
  assert.equal(session.isAcknowledged(first), false);
  const restored = await session.generate(facts, base.facts_digest);
  assert.equal(restored.draft.draft_digest, first.draft.draft_digest);
  assert.equal(session.acknowledge(first), false);
  assert.equal(session.isAcknowledged(restored), false);
  assert.equal(session.acknowledge(restored), true);
  await session.generate({...facts, place:'Khác'}, base.facts_digest);
  assert.equal(session.isAcknowledged(restored), false);
});

test('a late response cannot replace a newer reviewed preview', async () => {
  let finish;
  const slow = new Promise(resolve => { finish = resolve; });
  const responses = [slow, inspect(line).generate()];
  const session = createInspectionReview({generate: () => responses.shift()});
  const old = session.generate(facts, base.facts_digest);
  const latest = await session.generate(facts, base.facts_digest);
  assert.equal(session.acknowledge(latest), true);
  finish(await inspect(line).generate());
  assert.equal((await old).status, 'superseded');
  assert.equal(session.isAcknowledged(latest), true);
});

test('inspection preview fills local facts once and cannot use the template export path', async () => {
  const result = await previewInspection(facts, base.facts_digest, { async generate(request) {
    assert.deepEqual(Object.keys(JSON.parse(request.input)), ['handover_intent', 'evidence']);
    assert.ok(!request.input.includes(facts.items[0].name));
    return inspect(line).generate();
  } });
  assert.equal(result.status, 'review_required');
  assert.equal(result.evidence.kind, 'fixture');
  assert.equal(result.paragraph, line.replace('{device}', 'Laptop mẫu').replace('{condition}', 'Tốt'));
  assert.equal(result.draft.blocks.find(b => b.kind === 'table').rows[0].at(-1), 'Tốt');
  assert.ok(result.draft.blocks.some(b => b.text?.includes('không phải là cam kết bảo hành.')));
  const changed = structuredClone(result.draft);
  changed.formal.signatures[0][2] = 'Khác';
  assert.notEqual(result.draft.draft_digest, draftContentDigest(changed));
  for (const key of ['unit','subject']) {
    const other = structuredClone(result.draft);
    other.formal[key] = 'Khác';
    assert.notEqual(result.draft.draft_digest, draftContentDigest(other));
  }
  assert.equal(result.draft.draft_digest, draftContentDigest(result.draft));
  assert.notEqual(result.draft.draft_digest, base.draft_digest);
  assert.equal(validateHandoverSnapshot({ facts, facts_digest: base.facts_digest,
    template_version: base.template_version, draft_digest: result.draft.draft_digest }).status, 409);
});

test('rejects a duplicate print note inside multiline responsibilities', async () => {
  const input = {...facts, responsibilities:'Kiểm tra phụ kiện.\nViệc ghi nhận tình trạng khi kiểm tra không phải là cam kết bảo hành.'};
  assert.equal((await previewInspection(input, buildHandoverDraft(input).draft.facts_digest, inspect(line))).status, 'blocked');
});

test('no paid call for stale facts, missing source or a list outside the preview scope', async () => {
  const never = { generate: async () => assert.fail('unexpected call') };
  assert.equal((await previewInspection({...facts, place:'Khác'}, base.facts_digest, never)).status, 'needs_confirmation');
  for (const [input, status] of [
    [{...facts, handover_intent:'temporary_loan'}, 'no_evidence'],
    [{...facts, items:[...facts.items, {...facts.items[0],asset_id:'TB-02'}]}, 'unsupported_scope']
  ]) assert.equal((await previewInspection(input, buildHandoverDraft(input).draft.facts_digest, never)).status, status);
});

test('rejects a lost negation, extra obligation, wrong reference or duplicated evidence', async () => {
  for (const provider of [inspect(line.replace('không ','')), inspect(line+' Phải trả phí.'),
    inspect(line, 'history:1'), inspect(line.replace('{condition}', 'mới'))])
    assert.equal((await previewInspection(facts, base.facts_digest, provider)).status, 'blocked');
  const input = {...facts, responsibilities:'Tình trạng thiết bị được ghi nhận tại thời điểm kiểm tra, không phải cam kết bảo hành.'};
  assert.equal((await previewInspection(input, buildHandoverDraft(input).draft.facts_digest, inspect(line))).status, 'blocked');
});

test('fixture trace separates the reference from the unapproved draft and optional suggestions',async()=>{
  const result=await reviewSupplement(facts,topic,fake({suggestions:['Kiểm tra lại mã tài sản.']}));
  assert.equal(result.status,'review_required');
  assert.equal(result.evidence.kind,'fixture');
  assert.equal(result.evidence.quote,quote);
  assert.equal(result.evidence.id,clause.evidence);
  assert.match(result.draft.draft_digest,/^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(result.draft).includes(quote),false);
  assert.equal(JSON.stringify(result.draft).includes('Kiểm tra lại mã'),false);
  assert.equal(result.suggestions.length,1);
});

test('unsupported topics and incomplete facts do not consume a provider call',async()=>{
  const never={generate:async()=>assert.fail('unexpected call')};
  assert.equal((await reviewSupplement(facts,topic+' tại đâu',never)).status,'no_evidence');
  assert.equal((await reviewSupplement(facts,'hoàn trả thiết bị',never)).status,'no_evidence');
  assert.equal((await reviewSupplement({...facts,items:[]},topic,never)).status,'needs_input');
});

test('questions block review; empty clauses abstain; mismatched or repeated references fail closed',async()=>{
  for(const [patch,status] of [
    [{questions:['Cần xác nhận phiên bản nào?']},'needs_input'],
    [{clauses:[]},'abstained'],[{clauses:[clause,clause]},'blocked'],
    [{clauses:[{...clause,evidence:'history:2'}]},'blocked']
  ]){
    const result=await reviewSupplement(facts,topic,fake(patch));
    assert.equal(result.status,status);
    assert.equal('draft' in result,false);
  }
});

test('altered party, obligation, number, negation or exception cannot reach review',async()=>{
  const original='Bên nhận hoàn trả thiết bị khi kết thúc sử dụng, trừ khi hai bên có thỏa thuận khác.';
  const loan={...facts,handover_intent:'temporary_loan'};
  for(const text of [original,original.replace('nhận','giao'),original.replace('hoàn trả','không hoàn trả'),
    original.split(',')[0]+'.',original+' Bên A phải trả 500 đồng.',original+' Nguyễn A.']){
    const result=await reviewSupplement(loan,'hoàn trả thiết bị',fake({clauses:[{...clause,evidence:'return:1',text}]}));
    assert.equal(result.status,text===original?'review_required':'blocked');
  }
});

test('duplicate facts are identified with their field even if a citation is supplied',async()=>{
  assert.deepEqual(await check(quote,{...facts,responsibilities:quote.toUpperCase()}),
    {status:'blocked',reason:'duplicate',field:'responsibilities'});
});

// Frozen synthetic v10 failure from prototype scripts/evaluate-draft-audit.ts (c4d79c1).
test('reports the paraphrased purpose, not merely an unmatched citation',async()=>{
  const input={...facts,purpose:'Giao máy tính để sử dụng trong công việc, không chuyển quyền sở hữu.'};
  const result=await check('Máy tính được cấp phục vụ công việc; việc giao nhận không làm thay đổi chủ sở hữu.',input);
  assert.deepEqual(result,{status:'blocked',reason:'duplicate',field:'purpose'});
});

test('different equipment, transfer, exception and negation are not labelled duplicates',async()=>{
  const input={...facts,purpose:'Bàn giao máy in để phục vụ đào tạo, không chuyển quyền sở hữu.'};
  const same='Máy in được giao phục vụ đào tạo, không chuyển giao quyền sở hữu.';
  assert.equal((await check(same,input)).reason,'duplicate');
  for(const changed of [same.replace('Máy in','Máy chiếu'),
    same.replace('không ',''),same+' Trừ trường hợp khác.',same.replace('phục vụ','không phục vụ')]){
    assert.equal((await check(changed,input)).reason,'unsupported_text');
  }
});
