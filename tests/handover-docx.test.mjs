import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildHandoverDraft } from '../src/handover-draft.ts';
import { buildHandoverDocx, createInspectionExport, blankHandoverForm, createAgreementExport } from '../src/handover-docx.ts';
import { intake } from '../src/ai/intake.ts';
import {draftContentDigest} from '../src/handover-draft.ts';

const facts = () => JSON.parse(readFileSync(new URL('../examples/handover.valid.json', import.meta.url)));
const request = (input=facts()) => {
  const draft = buildHandoverDraft(input).draft;
  return {facts:input,facts_digest:draft.facts_digest,template_version:draft.template_version,draft_digest:draft.draft_digest};
};
function member(buffer, name) {
  const dir = mkdtempSync(join(tmpdir(), 'vanban-docx-test-'));
  try {
    const file = join(dir, 'demo.docx'); writeFileSync(file, buffer);
    execFileSync('unzip', ['-t', file]);
    return execFileSync('unzip', ['-p', file, name], {encoding:'utf8',maxBuffer:2000000});
  } finally { rmSync(dir, {recursive:true,force:true}); }
}

function checkPrintLayout(body) {
  assert.ok(body.indexOf('Số:') >= 0 && body.indexOf('Số:') < body.indexOf('BIÊN BẢN'), 'number belongs in the masthead');
  assert.ok(body.indexOf('CỘNG HÒA') >= 0 && body.indexOf('CỘNG HÒA') < body.indexOf('</w:tbl>'));
  assert.match(body, /Bàn giao thiết bị/);
  assert.match(body, /w:pBdr/);
  assert.doesNotMatch(body, /──/);
  assert.match(body, /w:titlePg/);
  assert.match(body, /w:tblHeader/);
  assert.match(body, /w:pgMar[^>]+w:left="1701"/);
  assert.match(body, /w:pgMar[^>]+w:right="850"/);
}

test('agreement intake, confirmation, revision and both exports stay bound to the same facts',async()=>{
  const sample = JSON.parse(readFileSync(new URL('../examples/agreement.valid.json',import.meta.url)));
  let turn=await intake({prompt:'Soạn hợp đồng dịch vụ phần mềm. Phí 30 triệu đồng.'});
  const answers={...turn.answers,'milestones.1.id':'M2','payment_schedule.1.after_milestone':'M2'};
  // Name the two extra rows explicitly; the validator asks for the remaining cells.
  for (let i=0;i<40 && turn.status==='needs_input';i++) {
    const answer=turn.field.split('.').reduce((obj,k)=>obj[k],sample);
    assert.notEqual(answer,undefined,turn.field);
    turn=await intake({document_type:turn.document_type,answers:i?turn.answers:answers,field:turn.field,answer:String(answer)});
  }
  assert.equal(turn.status,'confirm_facts');
  assert.deepEqual(turn.facts,sample);
  let calls=0;
  const session=createAgreementExport(async buffer=>{
    calls++;
    const xml=member(buffer,'word/document.xml');
    for(const text of ['HỢP ĐỒNG DỊCH VỤ PHẦN MỀM','30.000.000 VND','Đã bao gồm thuế',
      '10.000.000','20.000.000','Sau mốc M2','25/03/2027','31/03/2027',sample.scope,
      sample.provider.legal_name,sample.customer.legal_name,sample.acceptance_criteria])
      assert.ok(xml.includes(text),text);
    assert.doesNotMatch(xml,/BIÊN BẢN|BÊN GIAO|bảo hành|10%/);
    return Buffer.from('%PDF-test');
  });
  const preview=await session.generate(turn.facts,turn.facts_digest);
  assert.equal(preview.status,'review_required');
  assert.equal((await session.exportFiles(preview)).code,'review_required');
  for (const change of [p=>p.draft.signers[1][1]='Sai tên',p=>p.draft.blocks.at(-1).rows[0][1]='1']) {
    const edited=structuredClone(preview);
    change(edited);
    assert.notEqual(draftContentDigest(edited.draft),preview.draft.draft_digest);
    assert.equal(session.acknowledge(edited),false);
  }
  assert.equal(session.acknowledge(preview),true);
  const files=await session.exportFiles(preview);
  assert.equal(files.draft_digest,preview.draft.draft_digest);
  assert.equal(files.pdf.toString(),'%PDF-test');
  const changed={...sample,scope:'Thay đổi phạm vi'};
  assert.equal((await session.generate(changed,turn.facts_digest)).status,'needs_confirmation');
  assert.equal((await session.exportFiles(preview)).code,'review_required');
  const restored=await session.generate(sample,turn.facts_digest);
  assert.notEqual(restored.revision,preview.revision);
  assert.equal(session.acknowledge(preview),false);
  assert.equal((await session.exportFiles(restored)).code,'review_required');
  assert.equal((await session.generate(facts(),turn.facts_digest)).status,'needs_input');
  assert.equal(calls,1);
});

test('blank form has no case data or preset obligations', async () => {
  const body = member(await blankHandoverForm(facts()), 'word/document.xml');
  checkPrintLayout(body);
  assert.match(body, /BÊN NHẬN/);
  assert.doesNotMatch(body, /DEMO|Laptop|bảo hành|sở hữu|Người giao giả/);
});

test('only the current acknowledged AI snapshot reaches both formats', async () => {
  const text = 'Vào thời điểm kiểm tra, tình trạng {device} được ghi nhận là {condition}. Nội dung này không cấu thành cam kết bảo hành.';
  const provider = {generate: async () => JSON.stringify({
    clauses: [{text, fact:'handover_intent', evidence:'inspection:1'}], questions:[], suggestions:[]
  })};
  const conversions = [];
  const session = createInspectionExport(provider, async bytes => {
    conversions.push(bytes);
    if (conversions.length === 2) session.invalidate();
    return Buffer.from('%PDF-test');
  });
  const input = {...facts(),responsibilities:'Đối chiếu số sê-ri.\nKiểm tra phụ kiện.'};
  const view = await session.generate(input, request(input).facts_digest);
  const blocked = async value => assert.equal((await session.exportFiles(value)).code, 'review_required');
  await blocked(view);
  assert.equal(session.acknowledge(view), true);
  const edited = structuredClone(view);
  edited.draft.blocks.at(-1).text = 'Thêm phí';
  await blocked(edited);
  assert.equal(conversions.length, 0);
  const files = await session.exportFiles(view);
  assert.equal(files.buffer, conversions[0]);
  assert.equal(files.pdf.toString(), '%PDF-test');
  assert.equal(files.draft_digest, view.draft.draft_digest);
  const body = member(files.buffer, 'word/document.xml');
  checkPrintLayout(body);
  assert.match(body, /w:firstLine="567"/);
  assert.match(body, /w:jc w:val="both"/);
  assert.match(body, /Đối chiếu số sê-ri\.<\/w:t>.*?<\/w:p><w:p>.*?Kiểm tra phụ kiện\./s);
  assert.doesNotMatch(body, /<w:br\s*\/>/);
  assert.ok(body.indexOf('ĐƠN VỊ MẪU') >= 0 && body.indexOf('ĐƠN VỊ MẪU') < body.indexOf('Số:'));
  for (const phrase of ['CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM','Độc lập - Tự do - Hạnh phúc',
    'BIÊN BẢN','Số: DEMO-01','ngày 08 tháng 12 năm 2026, tại Phòng mẫu',
    'Mã tài sản','TB-01','Laptop mẫu','Tốt','không cấu thành cam kết bảo hành.',
    'BÊN GIAO','BÊN NHẬN','(Ký, ghi rõ họ tên)']) assert.ok(body.includes(phrase), phrase);
  assert.equal(body.split('Laptop mẫu').length, 2);
  assert.equal(body.split('Người giao giả').length, 3);
  assert.equal(body.split('Người nhận giả').length, 3);
  assert.doesNotMatch(body,/inspection:1|do người lập cung cấp|VanBanAI|đã ký|đã giao đủ|lập thành 02 bản/);
  assert.ok(member(files.buffer, 'word/footer1.xml').includes(view.draft.notice));
  await blocked(view); // invalidated during PDF conversion
  await blocked(view);
  assert.equal(conversions.length, 2);
});

test('exports an editable DOCX with exact preview content and visible demo boundaries', async () => {
  const result = await buildHandoverDocx(request());
  assert.equal(result.success, true);
  assert(Buffer.isBuffer(result.buffer));
  const xml = member(result.buffer, 'word/document.xml');
  for (const text of ['Biên bản bàn giao thiết bị','Số biên bản: DEMO-01','08/12/2026',
    'Người giao giả','Người nhận giả','TB-01','Laptop mẫu','DEMO','Chiếc','Tốt',
    'Sử dụng thiết bị giả lập','Nội dung trách nhiệm giả do người nhập cung cấp','BẢN NHÁP DEMO']) assert(xml.includes(text), text);
  assert.equal((xml.match(/Nội dung trách nhiệm giả do người nhập cung cấp/g)||[]).length, 1);
  assert.doesNotMatch(xml, /đã ký|đã phê duyệt|bồi thường/);
  assert.match(xml, /w:tblHeader/);
  assert.match(xml, /w:pgSz[^>]*w:w="11906"[^>]*w:h="16838"/);
  assert.match(member(result.buffer, 'word/styles.xml'), /Times New Roman/);
  assert.match(member(result.buffer, 'word/header1.xml'), /DEMO/);
});

test('preserves multiline Vietnamese and safely escapes XML characters without mutating facts', async () => {
  const input = facts();
  input.purpose = 'Dùng thử <A> & "B"\nKhông chuyển sở hữu.';
  input.responsibilities = 'Giữ nguyên ngoại lệ: không tự thêm nghĩa vụ.';
  input.items.push({...input.items[0],asset_id:'TB-Ắ',quantity:17});
  const before = structuredClone(input);
  const result = await buildHandoverDocx(request(input));
  assert.equal(result.success, true);
  const xml = member(result.buffer,'word/document.xml');
  assert.match(xml, /Dùng thử &lt;A&gt; &amp;/);
  assert.match(xml, /w:br/);
  assert(xml.includes('Không chuyển sở hữu.'));
  assert(xml.includes('TB-Ắ')); assert.match(xml, />17<\/w:t>/);
  assert.deepEqual(input, before);
});

test('refuses malformed envelopes, invalid facts and mismatched preview snapshots', async () => {
  for (const [input,status,code] of [
    [{},400,'invalid_export_request'],
    [{...request(),approved:true},400,'invalid_export_request'],
    [{...request(),facts:{}},422,'required'],
    [{...request(),facts_digest:'0'.repeat(64)},409,'draft_mismatch'],
    [{...request(),template_version:'old-template'},409,'draft_mismatch'],
    [{...request(),facts:{...facts(),place:'Đã sửa'}},409,'draft_mismatch'],
  ]) {
    const result = await buildHandoverDocx(input);
    assert.equal(result.success,false); assert.equal(result.status,status);
    assert.equal(result.errors[0].code,code);
    assert.equal(Object.hasOwn(result,'buffer'),false);
  }
});

test('keeps all thirty equipment rows and the last record in the Word table', async () => {
  const input = facts();
  input.items = Array.from({length:30},(_,i)=>({...input.items[0],asset_id:'TB-'+String(i+1).padStart(2,'0'),quantity:i+1}));
  const result = await buildHandoverDocx(request(input));
  assert.equal(result.success,true);
  const xml = member(result.buffer,'word/document.xml');
  assert.equal((xml.match(/<w:tr[ >]/g)||[]).length,31);
  assert(xml.includes('TB-30')); assert.match(xml, />30<\/w:t>/);
});

test('never exports XML-forbidden controls or replaces broken Unicode in confirmed facts', async () => {
  const valid = request();
  for (const invalid of ['\u0000','\u000B','\uD800','\uDC00']) {
    const input = facts(); input.purpose = 'Trước'+invalid+'sau'; input.items[0].name += invalid;
    const result = await buildHandoverDocx({...valid,facts:input});
    assert.equal(result.success,false);
    assert.equal(result.status,422);
    assert.deepEqual(result.errors.map(e=>({code:e.code,path:e.path})),[
      {code:'invalid_text',path:['purpose']},{code:'invalid_text',path:['items',0,'name']},
    ]);
    assert.equal(Object.hasOwn(result,'buffer'),false);
  }
});
