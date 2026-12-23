import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { reviewSupplement } from '../src/ai/review.ts';

const facts=JSON.parse(readFileSync(new URL('../examples/handover.valid.json',import.meta.url)));
const topic='lịch sử chỉnh sửa biên bản';
const quote='Mỗi lần chỉnh sửa biên bản tạo một phiên bản mới để truy lại bản trước.';
const clause={text:quote,fact:'handover_intent',evidence:'history:1'};
const fake=(changes={})=>({generate:async()=>JSON.stringify({clauses:[clause],questions:[],suggestions:[],...changes})});
const check=(text,input=facts)=>reviewSupplement(input,topic,fake({clauses:[{...clause,text}]}));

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
