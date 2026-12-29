import test from 'node:test';
import assert from 'node:assert/strict';
import {intake} from '../src/ai/intake.ts';
import {flexibleDraft} from '../src/ai/flexible-draft.ts';

test('changing a time may repeat the unchanged day but cannot silently replace another fact',async()=>{
  const stub=value=>({generate:async()=>JSON.stringify(value)});
  const prompt='Tôi là Vân, nhắn cô Hà xin đổi lịch sang 4 giờ chiều thứ sáu tại phòng Lam.';
  const a=await intake({prompt},stub({type:'document',title:'Tin nhắn',quotes:[],
    facts:[{key:'giờ',quote:'4 giờ chiều'},{key:'ngày',quote:'thứ sáu'}]}));
  for(const day of ['thứ sáu','thứ bảy']){
    const b=await intake({context:a.context,message:'Đổi sang 5 giờ chiều '+day+'.'},
      stub({type:'update',facts:[{key:'giờ',quote:'5 giờ chiều'}]}));
    assert.deepEqual(b.options,['4 giờ chiều','5 giờ chiều']);
    const {context}=await intake({context:b.context,pick:'5 giờ chiều'});
    const {request_digest}=await intake({context,confirm:true});
    const out=await flexibleDraft({context,request_digest});
    if(day==='thứ bảy')assert.equal(out.status,'reconcile_changes');
    else{
      assert.equal(out.status,'review_required');
      assert.equal(out.draft.blocks[0].text,prompt.replace('4 giờ','5 giờ'));
    }
  }
});

test('different quote boundaries for the same day do not duplicate it in a corrected draft',async()=>{
  const stub=value=>({generate:async()=>JSON.stringify(value)});
  const prompt='Hẹn ở xưởng lúc 3 giờ chiều thứ tư.';
  const a=await intake({prompt},stub({type:'document',title:'Tin nhắn',quotes:[],
    facts:[{key:'time',quote:'3 giờ chiều'},{key:'date',quote:'thứ tư'}]}));
  assert.equal(a.details.date,'thứ tư');
  const b=await intake({context:a.context,message:'Đổi sang 6 giờ chiều thứ tư.'},
    stub({type:'update',facts:[{key:'time',quote:'6 giờ chiều thứ tư'}]}));
  const {context}=await intake({context:b.context,pick:b.options[1]});
  const {request_digest}=await intake({context,confirm:true});
  const out=await flexibleDraft({context,request_digest});
  assert.equal(out.draft.blocks[0].text,'Hẹn ở xưởng lúc 6 giờ chiều thứ tư.');
});

test('a clock under a Vietnamese time label is not a second schedule when the next turn uses time',async()=>{
  const stub=value=>({generate:async()=>JSON.stringify(value)});
  const prompt='Nhắn cả nhóm gặp lúc 4 giờ chiều thứ bảy.';
  const a=await intake({prompt},stub({type:'document',title:'Tin nhắn',quotes:[],
    facts:[{key:'thời gian',quote:'4 giờ chiều thứ bảy'}],
    plan:{outline:['Hẹn gặp'],optional:[],missing:['thời gian','ngày','giờ'],sourceRequired:false}}));
  assert.equal(a.next,'confirm');
  const b=await intake({context:a.context,message:'Đổi sang 6 giờ chiều thứ bảy.'},
    stub({type:'update',facts:[{key:'time',quote:'6 giờ chiều thứ bảy'}]}));
  assert.deepEqual(b.options,['4 giờ chiều','6 giờ chiều']);
  const c=await intake({context:b.context,pick:b.options[1]});
  assert.deepEqual(c.details,{time:'6 giờ chiều',date:'thứ bảy'});
  const d=await intake({prompt:'Nhờ báo thời gian xử lý là hai ngày.'},stub({
    type:'document',title:'Tin nhắn',quotes:[],facts:[{key:'thời gian',quote:'hai ngày'}]}));
  assert.deepEqual(d.details,{'thời gian':'hai ngày'});
});

test('a labelled appointment clock and time refer to one choice, not simultaneous schedules',async()=>{
  const stub=value=>({generate:async()=>JSON.stringify(value)});
  const a=await intake({prompt:'Tập kịch lúc 4 giờ chiều thứ sáu.'},stub({
    type:'document',title:'Thông báo',quotes:[],facts:[{key:'giờ hẹn',quote:'4 giờ chiều'}]}));
  const b=await intake({context:a.context,message:'Đổi sang 6 giờ chiều thứ sáu.'},
    stub({type:'update',facts:[{key:'time',quote:'6 giờ chiều'}]}));
  assert.deepEqual(b.options,['4 giờ chiều','6 giờ chiều']);
  assert.equal((await intake({context:b.context,confirm:true})).status,'invalid_input');
});

test('one clock with a daypart does not conflict with its own annotation',async()=>{
  const prompt='Hẹn ở xưởng lúc 2 giờ chiều thứ ba.';
  for(const key of ['giờ hẹn','time']){
    const view=await intake({prompt},{generate:async()=>JSON.stringify({
      type:'document',title:'Thông báo họp',quotes:[],
      facts:[{key,quote:'2 giờ chiều thứ ba'}],
      plan:{outline:['Hẹn gặp'],optional:[],missing:[],sourceRequired:false}
    })});
    assert.equal(view.next,'confirm');
    assert.deepEqual(view.details,{time:'2 giờ chiều',date:'thứ ba'});
  }
});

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
