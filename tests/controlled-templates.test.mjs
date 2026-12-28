import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {intake} from '../src/ai/intake.ts';
import {buildHandoverDraft} from '../src/handover-draft.ts';
import {previewAgreement} from '../src/agreement-draft.ts';
import {sampleConfirmation} from '../examples/agreement-demo.mjs';
import {controlledTemplates,selectTemplate} from '../src/controlled-templates.ts';

test('two existing renderers use their registered version without changing their output contract',async()=>{
  const handover=JSON.parse(readFileSync(new URL('../examples/handover.valid.json',import.meta.url)));
  const {facts,facts_digest}=await sampleConfirmation();
  for(const draft of [buildHandoverDraft(handover).draft,previewAgreement(facts,facts_digest).draft]){
    const template=selectTemplate(draft.title);
    assert.equal(template.id,draft.document_type);
    assert.equal(draft.template_version,template.version);
    assert.ok(template.prompt);
    assert.ok(template.outline.length);
  }
  assert.equal(selectTemplate('Hợp đồng thuê nhà và hợp đồng dịch vụ phần mềm'),undefined);
  assert.equal(selectTemplate('Bàn giao công việc, không phải thiết bị'),undefined);
});

test('lease template exposes only an explicit fixture outline and literal terms',async()=>{
  const prompt='Soạn hợp đồng thuê căn hộ 9 tháng, giá thuê 7 triệu mỗi tháng, đặt cọc 2 tháng.';
  const first=await intake({prompt});
  const approved=await intake({context:first.context,confirm:true});
  const template=approved.plan.template;
  assert.equal(template.id,'housing_lease');
  assert.equal(template.version,controlledTemplates.housing_lease.version);
  assert.equal(template.source.kind,'fixture');
  assert.equal(template.source.revision,1);
  assert.equal(template.preview.length,4);
  assert.ok(template.preview.some(s=>s.includes('đặt cọc 2 tháng')));
  assert.doesNotMatch(template.preview.join(' '),/14 triệu|bồi thường|VND/);
  assert.ok(approved.plan.draftBlocks.length);
  assert.equal(approved.request_digest,undefined);
  const bad=await intake({prompt:'Soạn hợp đồng thuê nhà 0 tháng, giá thuê 0 triệu mỗi tháng.'});
  assert.equal(bad.next,'clarify');
  assert.equal(bad.plan.template.preview.length,0);
  const incomplete=await intake({prompt:'Soạn hợp đồng thuê nhà 3 tháng, giá thuê 4 triệu.'});
  assert.equal(incomplete.next,'clarify');
  assert.equal(incomplete.plan.template.preview.length,0);
});
