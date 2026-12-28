import test from 'node:test';
import assert from 'node:assert/strict';
import {intake} from '../src/ai/intake.ts';

const prompt='Nhờ viết hợp đồng thuê nhà, mười hai triệu là khoản thuê, chưa bàn cọc.';
const message='Đó là số trả trọn mỗi quý nhé.';
const first={type:'document',title:'Hợp đồng thuê nhà',quotes:['mười hai triệu'],
  facts:[{key:'price',quote:'mười hai triệu'}]};
const follow={type:'update',facts:[{key:'period',quote:'mỗi quý'}]};
const stub=value=>({generate:async()=>JSON.stringify(value)});

test('a contextual turn uses only the current request and relevant facts; confirmation does not call AI',async()=>{
  const a=await intake({prompt},stub(first));
  assert.equal(a.details.price,'mười hai triệu');
  assert.equal(a.next,'clarify');
  let calls=0;
  const ai={generate:async({input})=>{
    calls++;
    assert.equal(JSON.parse(input).message,message);
    assert.ok(input.includes('mười hai triệu'));
    assert.ok(!input.includes('chưa bàn cọc'));
    return JSON.stringify(follow);
  }};
  const b=await intake({context:a.context,message},ai);
  assert.equal(b.details.period,'mỗi quý');
  assert.equal(b.next,'confirm');
  assert.equal((await intake({context:b.context,confirm:true},ai)).next,'confirmed');
  assert.equal(calls,1);
  const forged=structuredClone(b.context);
  forged.turns[0]='Hợp đồng thuê nhà giá hai triệu.';
  assert.equal((await intake({context:forged,confirm:true})).status,'invalid_input');
});

test('invalid extractions cannot overwrite facts; a different document is isolated',async()=>{
  const a=await intake({prompt},stub(first));
  for(const facts of [[{key:'price',quote:'90 triệu'}],[{key:'__proto__',quote:'mỗi quý'}]]){
    await assert.rejects(intake({context:a.context,message},stub({type:'update',facts})),{code:'invalid_response'});
  }
  assert.deepEqual(a.context.turns,[prompt]);
  const changed=await intake({context:a.context,message:'Bây giờ tôi cần một bài phát biểu.'},stub({type:'new_request'}));
  assert.equal(changed.status,'new_request');
  assert.ok(!JSON.stringify(changed).includes('triệu'));
});
