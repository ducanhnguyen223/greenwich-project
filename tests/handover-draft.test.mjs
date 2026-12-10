import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { buildHandoverDraft } from '../src/handover-draft.ts';

const facts = () => JSON.parse(readFileSync(new URL('../examples/handover.valid.json', import.meta.url)));

test('assembles a review-required demo draft with every supplied fact and no extra obligations', () => {
  const result = buildHandoverDraft(facts());
  assert.equal(result.success, true);
  const draft = result.draft;
  assert.equal(draft.document_type, 'device_handover');
  assert.equal(draft.status, 'review_required');
  assert.equal(draft.mode, 'demo');
  assert.equal(draft.generation_kind, 'deterministic');
  assert.equal(draft.template_version, 'handover-demo-v1');
  assert.equal(draft.title, 'Biên bản bàn giao thiết bị');
  assert.match(draft.notice, /DEMO/);
  assert.match(draft.notice, /chưa dùng AI/);
  assert.match(draft.facts_digest, /^[a-f0-9]{64}$/);
  assert.deepEqual(draft.blocks, [
    {kind:'paragraph',text:'Số biên bản: DEMO-01'},
    {kind:'paragraph',text:'Ngày bàn giao: 08/12/2026 — Địa điểm: Phòng mẫu'},
    {kind:'paragraph',text:'Tính chất giao nhận (theo khai báo): Giao để quản lý/sử dụng; không thể hiện chuyển quyền sở hữu'},
    {kind:'heading',text:'Các bên bàn giao'},
    {kind:'paragraph',text:'Bên giao: Người giao giả — Nhân viên; đơn vị: Đơn vị mẫu.'},
    {kind:'paragraph',text:'Bên nhận: Người nhận giả — Nhân viên; đơn vị: Đơn vị mẫu.'},
    {kind:'heading',text:'Thiết bị bàn giao'},
    {kind:'table',headers:['Mã tài sản','Thiết bị','Số serial','Số lượng','Đơn vị','Tình trạng'],rows:[['TB-01','Laptop mẫu','DEMO','1','Chiếc','Tốt']]},
    {kind:'heading',text:'Mục đích do người lập cung cấp'},
    {kind:'paragraph',text:'Sử dụng thiết bị giả lập'},
    {kind:'heading',text:'Trách nhiệm do người lập cung cấp'},
    {kind:'paragraph',text:'Nội dung trách nhiệm giả do người nhập cung cấp'},
  ]);
  assert.doesNotMatch(JSON.stringify(draft.blocks), /bồi thường|cam kết|đã ký|căn cứ pháp lý/i);
});

test('preserves Vietnamese, exceptions, item order and quantities without mutating input', () => {
  const input = facts();
  input.document_number = '  DEMO-01  ';
  input.purpose = 'Dùng nội bộ\nKhông chuyển quyền sở hữu.';
  input.responsibilities = 'Không tự bổ sung nghĩa vụ; chỉ áp dụng khi hai bên cung cấp thêm thông tin.';
  input.items.push({...input.items[0],asset_id:'Mã-Ắ',serial:'S-02',quantity:17});
  const before = structuredClone(input);
  Object.freeze(input.items[0]); Object.freeze(input.items); Object.freeze(input);
  const result = buildHandoverDraft(input);
  assert.equal(result.success, true);
  assert.deepEqual(input, before);
  const table = result.draft.blocks.find(b => b.kind === 'table');
  assert.deepEqual(table.rows[1], ['Mã-Ắ','Laptop mẫu','S-02','17','Chiếc','Tốt']);
  const paragraphs = result.draft.blocks.filter(b => b.kind === 'paragraph').map(b => b.text);
  assert.equal(paragraphs.filter(t => t === input.purpose).length, 1);
  assert.equal(paragraphs.filter(t => t === input.responsibilities).length, 1);
  assert.equal(paragraphs[0], 'Số biên bản: DEMO-01');
});

test('refuses invalid facts with actionable paths and no partial draft', () => {
  for (const [input, code, path] of [
    [{},'required',['document_number']],
    [{...facts(),handover_date:'2026-04-31'},'invalid_date',['handover_date']],
    [{...facts(),items:[...facts().items,{...facts().items[0],asset_id:'tb-01'}]},'duplicate_asset_id',['items',1,'asset_id']],
    [{...facts(),approved:true},'unknown_field',['approved']],
  ]) {
    const result = buildHandoverDraft(input);
    assert.equal(result.success, false);
    assert.equal(Object.hasOwn(result,'draft'), false);
    assert(result.errors.some(e => e.code === code && JSON.stringify(e.path) === JSON.stringify(path)));
  }
});

test('binds the draft to normalized facts and produces fresh deterministic output', () => {
  const first = buildHandoverDraft(facts()).draft;
  assert.deepEqual(buildHandoverDraft(facts()).draft, first);
  assert.equal(buildHandoverDraft({...facts(),place:'  Phòng mẫu  '}).draft.facts_digest, first.facts_digest);
  for (const changed of [
    {...facts(),place:'Phòng khác'}, {...facts(),handover_date:'2028-02-29'},
    {...facts(),handover_intent:'temporary_loan'},
    {...facts(),receiving_party:{...facts().receiving_party,role:'Vai trò khác'}},
    {...facts(),items:[{...facts().items[0],quantity:2}]},
  ]) assert.notEqual(buildHandoverDraft(changed).draft.facts_digest, first.facts_digest);
  first.blocks.length = 0;
  assert.equal(buildHandoverDraft(facts()).draft.blocks.length, 12);
});
