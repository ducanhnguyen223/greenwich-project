import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createDeepSeek } from '../src/ai/deepseek.ts';
import { parseCandidate, prepareHandover } from '../src/ai/candidate.ts';

const facts = JSON.parse(readFileSync(new URL('../examples/handover.valid.json', import.meta.url)));
const clause = { text:'Giữ nguyên phiên bản cũ.', fact:'handover_intent', evidence:'demo:1' };
const candidate = { clauses:[clause], questions:[], suggestions:[] };

test('strictly parses a single bounded JSON object, not prose or self-approval', () => {
  assert.deepEqual(parseCandidate(JSON.stringify(candidate)), candidate);
  for (const bad of ['{}', 'null', 'not JSON', 'text '+JSON.stringify(candidate),
    JSON.stringify(candidate)+'{}', ' '.repeat(250001), JSON.stringify({...candidate,approved:true}),
    JSON.stringify({...candidate,questions:[' ']}), JSON.stringify({...candidate,clauses:Array(9).fill(clause)})]) {
    assert.throws(()=>parseCandidate(bad), {code:'invalid_response'});
  }
  for (const patch of [{text:'x\u0000'}, {text:7}, {fact:'invented'}, {evidence:''}, {extra:true}]) {
    assert.throws(()=>parseCandidate(JSON.stringify({...candidate,clauses:[{...clause,...patch}]})),
      {code:'invalid_response'});
  }
});

test('duplicate keys cannot erase required questions or replace a citation',()=>{
  const raw=JSON.stringify(candidate);
  for(const invalid of [
    raw.replace('"questions":[]','"questions":["Cần hỏi lại?"],"questions":[]'),
    raw.replace('"evidence":','"evid\\u0065nce":"other","evidence":')
  ]) assert.throws(()=>parseCandidate(invalid), {code:'invalid_response'});
  const escaped={...candidate,questions:['Mã: "A:B" hay \\C?']};
  assert.deepEqual(parseCandidate(JSON.stringify(escaped)),escaped);
});

test('missing or invalid fields request corrections; missing context abstains before generation', async () => {
  let calls=0;
  const provider={generate:async()=>{calls++;return JSON.stringify(candidate);}};
  const missing=await prepareHandover({...facts,receiving_party:{...facts.receiving_party,name:' '}},[],provider);
  assert.equal(missing.status,'needs_input');
  assert.deepEqual(missing.errors[0].path,['receiving_party','name']);
  assert.equal((await prepareHandover({...facts,handover_date:'2026-02-31'},[],provider)).status,'needs_input');
  assert.equal((await prepareHandover(facts,[],provider)).status,'no_evidence');
  assert.equal(calls,0);
});

test('fixture transport receives JSON mode and only the relevant fact, never the whole form', async () => {
  const requests=[];
  const provider=createDeepSeek('fixture-only',async (_,options)=>{
    requests.push(JSON.parse(options.body));
    return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify(candidate)}}]});
  });
  const result=await prepareHandover(facts,[{id:clause.evidence,quote:clause.text}],provider);
  assert.equal(result.status,'candidate');
  assert.deepEqual(result.candidate,candidate);
  assert.equal(requests.length,1);
  assert.deepEqual(requests[0].response_format,{type:'json_object'});
  assert.match(requests[0].messages[0].content,/json/i);
  assert.deepEqual(JSON.parse(requests[0].messages[1].content).facts,{handover_intent:'internal_use'});
});
