import assert from 'node:assert/strict';
import test from 'node:test';
import { agreementCases } from '../src/agreement-cases.ts';
import { run, sampleConfirmation } from '../examples/agreement-demo.mjs';

const identity={workspaceId:'sample',ownerId:'one'};
const {facts,facts_digest}=await sampleConfirmation();

function fixture() {
  const rows=[];
  const collection={
    async findOne(filter,{sort}) {
      assert.deepEqual(sort,{version:-1});
      return rows.findLast(row=>Object.entries(filter).every(([k,v])=>row[k]===v)) ?? null;
    },
    async insertOne(row) {
      if (rows.some(r=>r._id===row._id)) throw new Error('duplicate');
      rows.push(structuredClone(row));
      return {acknowledged:true};
    }
  };
  const db={collection:()=>collection};
  return {rows,collection,db,cases:agreementCases(db,identity)};
}

test('open returns facts for confirmation, never chat, a prior approval or an untrusted draft',async()=>{
  const {cases,rows,collection}=fixture();
  await assert.rejects(cases.save({...facts,prompt:'unexpected'},facts_digest),/invalid_facts/);
  await assert.rejects(cases.save({...facts,scope:'Khác'},facts_digest),/confirmation_required/);
  assert.equal(rows.length,0);
  const ref=await cases.save(facts,facts_digest);
  assert.deepEqual(await cases.open(ref.caseId),{ref,status:'confirm_facts',facts,facts_digest});
  assert.deepEqual(Object.keys(rows[0]).sort(),
    ['_id','caseId','draft','facts','ownerId','savedAt','version','workspaceId']);
  rows[0].draft.title='changed';
  await assert.rejects(cases.open(ref.caseId),/invalid_snapshot/);
  collection.insertOne=async()=>({acknowledged:false});
  await assert.rejects(cases.save(facts,facts_digest),/save_unconfirmed/);
});

test('isolate both owner and workspace, reject stale and concurrent writes',async()=>{
  const {db,cases,rows}=fixture();
  const ref=await cases.save(facts,facts_digest);
  for (const change of [{ownerId:'two'},{workspaceId:'other'}]) {
    const other=agreementCases(db,{...identity,...change});
    assert.equal(await other.open(ref.caseId),null);
    await assert.rejects(other.save(facts,facts_digest,ref),/unavailable_version/);
  }
  await assert.rejects(cases.open({$ne:null}));
  assert.throws(()=>agreementCases(db,{...identity,ownerId:{$ne:null}}));
  const writes=await Promise.allSettled([1,2].map(()=>cases.save(facts,facts_digest,ref)));
  assert.equal(writes.filter(w=>w.status==='fulfilled').length,1);
  await assert.rejects(cases.save(facts,facts_digest,ref),/unavailable_version/);
  assert.deepEqual(rows.map(v=>v.version),[1,2]);
});

test('CLI: opt in, reopen, edit one field, preserve the original and rotate review code',async t=>{
  const {cases,db,rows}=fixture();
  t.mock.method(console,'log',()=>{});
  t.mock.method(console,'table',()=>{});
  const codes=[];
  const cli=(...answers)=>({question(prompt) {
    if (prompt.startsWith('LUU')) codes.push(prompt.split(', ')[1].split(' ')[0]);
    assert.ok(answers.length);
    return answers.shift();
  }});
  await run(cli('XAC NHAN',''),cases);
  assert.equal(rows.length,0);
  const ref=await run(cli('XAC NHAN','LUU'),cases);
  const reopened=agreementCases(db,identity);
  await run(cli('XAC NHAN',''),reopened,ref.caseId);
  assert.notEqual(codes[1],codes[2]);
  const scope='Kiểm tra thiết bị mẫu.';
  await run(cli('scope',scope,'XAC NHAN','LUU'),reopened,ref.caseId);
  assert.deepEqual(rows[0].facts,facts);
  assert.deepEqual((await cases.open(ref.caseId)).facts,{...facts,scope});
  await assert.rejects(run({async question(prompt) {
    if (!prompt.startsWith('LUU')) return 'XAC NHAN';
    const current=await cases.open(ref.caseId);
    await cases.save(facts,facts_digest,current.ref);
    return prompt.split(', ')[1].split(' ')[0];
  }},reopened,ref.caseId),/unavailable_version/);
});
