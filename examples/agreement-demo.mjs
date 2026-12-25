import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { intake } from '../src/ai/intake.ts';
import { createAgreementExport } from '../src/handover-docx.ts';

const sample = JSON.parse(readFileSync(new URL('agreement.valid.json',import.meta.url)));
const document_type = 'software_services_agreement';

// Only the synthetic demo supplies missing facts from a fixture. No implicit user approval.
export async function sampleConfirmation(previous={}) {
  const initial=await intake({prompt:'Soạn hợp đồng dịch vụ phần mềm. Phí dịch vụ: 30000000 VND.'});
  const answers={...initial.answers,...previous,'milestones.1.id':'M2','payment_schedule.1.after_milestone':'M2'};
  let turn=await intake({document_type,answers,field:'scope',answer:sample.scope});
  const supplied=['scope','milestones.1.id','payment_schedule.1.after_milestone'];
  while (turn.status==='needs_input') {
    const {field,answers}=turn;
    assert.ok(!Object.hasOwn(answers,field),'Unexpected repeated question: '+field);
    const answer=field.split('.').reduce((v,k)=>v[k],sample);
    assert.notEqual(answer,undefined);
    supplied.push(field);
    turn=await intake({document_type,answers,field,answer:String(answer)});
  }
  assert.equal(turn.status,'confirm_facts');
  assert.deepEqual(turn.facts,sample);
  return {...turn,supplied};
}

async function run(cli) {
  let turn=await sampleConfirmation();
  while (true) {
    for (const [k,v] of Object.entries(turn.answers)) console.log(k+': '+v);
    if (turn.status==='needs_input') console.log(turn.question);
    const field=await cli.question('Nhập tên trường để sửa, Enter để hủy hoặc XAC NHAN nếu dữ kiện đúng: ');
    if (!field) return;
    if (field==='XAC NHAN' && turn.status==='confirm_facts') break;
    if (!Object.hasOwn(turn.answers,field)) continue;
    const answer=(await cli.question('Giá trị mới: ')).trim();
    if (answer) turn=await intake({document_type,answers:turn.answers,field,answer});
  }
  const session=createAgreementExport();
  const view=await session.generate(turn.facts,turn.facts_digest);
  assert.equal(view.status,'review_required');
  const {draft}=view;
  console.log(draft.title,draft.notice);
  for (const b of draft.blocks) console.log(b.text ?? [b.headers,...b.rows].map(row=>row.join('  ')).join('\n'));
  console.table(draft.signers);
  const code=draft.draft_digest.slice(0,12);
  if (await cli.question('Nhập '+code+' để duyệt và xuất bản mẫu, Enter để hủy: ')!==code) return;
  assert.ok(session.acknowledge(view));
  const files=await session.exportFiles(view);
  assert.ok(files.success);
  const dir='.local/agreement-'+view.revision;
  mkdirSync(dir,{recursive:true});
  writeFileSync(dir+'/agreement.docx',files.buffer,{flag:'wx'});
  writeFileSync(dir+'/agreement.pdf',files.pdf,{flag:'wx'});
  console.log(dir);
}

if (import.meta.main) {
  const cli=createInterface({input:process.stdin,output:process.stdout});
  try { await run(cli); } finally { cli.close(); }
}
