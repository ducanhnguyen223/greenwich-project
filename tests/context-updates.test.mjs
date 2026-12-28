import test from 'node:test';
import assert from 'node:assert/strict';
import {intake} from '../src/ai/intake.ts';
import {flexibleDraft} from '../src/ai/flexible-draft.ts';

test('retain literal durations and prices without converting units or asking twice',async()=>{
  for(const [duration,price,amount] of [['một năm','năm triệu','hai tháng'],['18 tháng','4 triệu','3 tháng']]){
    const prompt='Soạn hợp đồng thuê nhà trong '+duration+', giá là '+price+', đặt cọc bằng '+amount+' tiền nhà.';
    const first=await intake({prompt});
    assert.equal(first.next,'clarify');
    assert.equal(first.details.duration,duration);
    assert.equal(first.details.price,price);
    assert.ok(first.details.deposit.includes(amount));
    const next=await intake({context:first.context,message:'Số tiền trên tính cho từng tháng.'});
    assert.equal(next.next,'confirm');
    assert.equal(next.details.period,'từng tháng');
    assert.equal(next.details.price,price);
  }
});

test('resolve an abbreviated room change without losing the meeting time',async()=>{
  const first=await intake({prompt:'Thông báo họp nhóm lúc 9 giờ ngày 12/01/2027 tại phòng A.'});
  const change=await intake({context:first.context,message:'Chuyển địa điểm sang B nhé, giờ vẫn như cũ.'});
  assert.deepEqual(change.options,['phòng A','phòng B']);
  const picked=await intake({context:change.context,pick:'phòng B'});
  assert.deepEqual(picked.details,{time:'9 giờ',date:'12/01/2027',room:'phòng B'});
  const {request_digest}=await intake({context:picked.context,confirm:true});
  const output=await flexibleDraft({context:picked.context,request_digest});
  assert.match(output.draft.blocks[0].text,/9 giờ.*phòng B/);
  assert.doesNotMatch(JSON.stringify(output.draft),/phòng A|như cũ/);
  const unchanged=await intake({context:first.context,message:'Mời thêm tổ B.'});
  assert.equal(unchanged.details.room,'phòng A');
});
