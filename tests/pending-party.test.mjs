import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {intake} from '../src/ai/intake.ts';
import {buildHandoverDraft} from '../src/handover-draft.ts';
import {previewAgreement} from '../src/agreement-draft.ts';

const sample = name => JSON.parse(readFileSync(new URL('../examples/'+name+'.valid.json',import.meta.url)));
const provider = data => ({generate:async()=>JSON.stringify(data)});
const field = 'receiving_party.name';

test('ask for an unresolved recipient before confirmation, retaining known equipment',async()=>{
  const prompt='Lập biên bản bàn giao 2 chiếc Mẫu R11, người nhận chưa chốt.';
  const equipment={'items.0.name':'Mẫu R11','items.0.quantity':'2','items.0.unit':'chiếc'};
  let turn=await intake({prompt},provider({type:'device_handover',answers:{...equipment,[field]:'chưa chốt'}}));
  assert.deepEqual(turn.answers,equipment);
  const facts=sample('handover');
  const asked=[];
  while(turn.status==='needs_input' && asked.length<25) {
    asked.push(turn.field);
    const answer=turn.field.split('.').reduce((o,k)=>o[k],facts);
    assert.notEqual(answer,undefined);
    turn=await intake({answers:turn.answers,field:turn.field,answer:String(answer)});
  }
  assert.equal(asked.filter(k=>k===field).length,1);
  assert.equal(turn.status,'confirm_facts');
  assert.equal(turn.facts.receiving_party.name,facts.receiving_party.name);
  assert.equal(turn.facts.items[0].quantity,2);
  assert.ok(buildHandoverDraft(turn.facts).success);
});

test('a quoted question fragment is not an identified person',async()=>{
  for (const name of ['ai nhận','chưa biết là ai','chưa rõ ai nhận']) {
    const prompt='Bàn giao 1 chiếc Máy P15, '+(name==='ai nhận'?'chưa biết ai nhận':name)+'.';
    const turn=await intake({prompt},provider({type:'device_handover',answers:{[field]:name,'items.0.name':'Máy P15'}}));
    assert.deepEqual(turn.answers,{'items.0.name':'Máy P15'});
  }
});

test('uncertain corrections never replace a known person or create a conflict with a placeholder',async()=>{
  const answers={[field]:'Mẫu An','items.0.name':'Máy mẫu'};
  for (const answer of [' Chưa   xác định. ','KHÔNG RÕ'.normalize('NFD'),'Người nhận: chưa có','TBD']) {
    for (const input of [{answer},{message:answer}]) {
      const turn=await intake({answers,field,...input},provider({answers:{[field]:answer}}));
      assert.equal(turn.status,'needs_input');
      assert.equal(turn.field,field);
      assert.deepEqual(turn.answers,answers);
      assert.equal(turn.proposed,undefined);
    }
  }
  const stale=await intake({answers:{[field]:'chưa chốt'},field:'place',answer:'Văn phòng mẫu'});
  assert.equal(stale.answers[field],undefined);
});

test('validate identities at draft entry, without filtering free text or valid names',async()=>{
  const facts=sample('handover');
  facts.responsibilities='Chưa chốt thời điểm trả máy.';
  facts.receiving_party.name='Nguyễn Chốt';
  assert.ok(buildHandoverDraft(facts).success);
  for(const side of ['receiving_party','delivering_party']) {
    const result=buildHandoverDraft({...facts,[side]:{...facts[side],name:'Chưa biết'}});
    assert.equal(result.success,false);
    assert.ok(result.errors.some(e=>e.path.join('.')===side+'.name'));
  }
  const agreement=sample('agreement');
  agreement.customer.representative='chưa chốt';
  assert.equal(previewAgreement(agreement,'').status,'needs_input');
  const key='provider.legal_name';
  const previous={[key]:'Công ty Mẫu Lan'};
  const turn=await intake({document_type:'software_services_agreement',answers:previous,field:key,answer:'chưa rõ'});
  assert.deepEqual(turn.answers,previous);
  assert.equal(turn.field,key);
});
