import test from 'node:test';
import assert from 'node:assert/strict';
import {controlledTemplates} from '../src/controlled-templates.ts';
import {templateEvidence} from '../src/ai/evidence.ts';

test('pin a single synthetic excerpt to the right template revision and effective interval',()=>{
  const template=controlledTemplates.housing_lease;
  const asOf='2026-12-28';
  const valid=templateEvidence(template,asOf);
  assert.equal(valid.kind,'fixture');
  assert.equal(valid.quote,template.source.quote);
  assert.equal(valid.version,template.version);
  assert.match(valid.sha256,/^[a-f0-9]{64}$/);
  for(const candidates of [[],[valid,valid],[{...valid,id:'other'}],[{...valid,version:'future'}],
    [{...valid,document_type:'device_handover'}],[{...valid,revision:2}],
    [{...valid,quote:'tự thêm điều khoản'}],[{...valid,kind:'verified'}],
    [{...valid,validFrom:'2026-12-29'}],[{...valid,expires:'2026-12-28'}],
    [{...valid,expires:'2026-02-31'}]]){
    assert.equal(templateEvidence(template,asOf,candidates),null);
  }
  assert.equal(templateEvidence(template,'2026-02-31'),null);
  assert.equal(templateEvidence(template,asOf,[{...valid,expires:'2026-12-29'}]).id,valid.id);
});
