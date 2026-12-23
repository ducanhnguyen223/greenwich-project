import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { retrieveFixture } from '../src/ai/evidence.ts';

// Expected topical passage and whether it answers the whole request are separate labels.
const cases = [
  ['internal_use','LỊCH SỬ chỉnh sửa biên bản','history',true],
  ['internal_use','kiem tra tinh trang thiet bi','inspection',true],
  ['temporary_loan','HOÀN TRẢ THIẾT BỊ','return',true],
  ['internal_use','hoàn trả thiết bị',null,false],
  ['ownership_transfer','hoàn trả thiết bị',null,false],
  ['internal_use','thời hạn bảo hành',null,false],
  ['internal_use','lịch sử chỉnh sửa biên bản bao nhiêu ngày','history',false],
  ['temporary_loan','hoàn trả thiết bị tại đâu','return',false],
  ['internal_use','',null,false]
];
test('topical retrieval stays within scope and abstains on unsupported requests',()=>{
  const actual=cases.map(([intent,q])=>retrieveFixture(intent,q)?.source??null);
  assert.deepEqual(actual,cases.map(row=>row[2]));
  assert.deepEqual(cases.map(([intent,q])=>retrieveFixture(intent,q)?.answerable??false),
    cases.map(row=>row[3]));
});

test('evidence retains the exact passage and a reproducible revision hash',()=>{
  const hit=retrieveFixture('temporary_loan','hoàn trả thiết bị');
  assert.equal(hit.kind,'fixture');
  assert.equal(hit.id,'return:1');
  assert.equal(hit.quote,'Bên nhận hoàn trả thiết bị khi kết thúc sử dụng, trừ khi hai bên có thỏa thuận khác.');
  assert.equal(hit.sha256,createHash('sha256').update(hit.quote).digest('hex'));
  hit.quote='tampered';
  assert.notEqual(retrieveFixture('temporary_loan','hoàn trả thiết bị').quote,hit.quote);
});
