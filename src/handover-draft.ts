import { createHash } from 'node:crypto';
import { controlledTemplates } from './controlled-templates.ts';
import { handoverIntentLabels } from './handover-intent.ts';
import { validateHandoverInput, type HandoverFacts } from './handover-input.ts';

export type DraftBlock = { kind: 'heading' | 'paragraph'; text: string }
  | { kind: 'table'; headers: string[]; rows: string[][] };

export const equipmentColumns = ['STT','Tên thiết bị','Mã tài sản','Số sê-ri','ĐVT','SL','Tình trạng'] as const;

// Optional, confirmed details must survive both template and AI-assisted export.
export function handoverDetails(facts: HandoverFacts) {
  const line = (label: string, value?: string): DraftBlock[] =>
    value ? [{kind:'paragraph', text:label+': '+value}] : [];
  const party = (p: HandoverFacts['receiving_party']) => [
    ...line('Địa chỉ',p.address), ...line('Mã đăng ký',p.registration), ...line('Căn cứ đại diện',p.authority)
  ];
  return {
    party,
    time: facts.handover_time ? facts.handover_time.replace(':',' giờ ')+' phút' : '',
    items: facts.items.flatMap((item,i)=>[
      ...line('Phụ kiện (dòng '+(i+1)+')',item.accessories),
      ...line('Ngoại quan (dòng '+(i+1)+')',item.appearance)
    ]),
    distribution: facts.copies ? [{kind:'paragraph' as const,
      text:'Biên bản được lập thành '+facts.copies+' bản, bên giao giữ '+facts.copies_delivering+' bản, bên nhận giữ '+facts.copies_receiving+' bản.'}] : []
  };
}

export function handoverLayout(unit:string, number:string, sender:string, recipient:string) {
  return {
    unit, number:'Số: ' + number, subject:'Bàn giao thiết bị',
    national:'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', motto:'Độc lập - Tự do - Hạnh phúc',
    signatures:[['BÊN GIAO','(Ký, ghi rõ họ tên)',sender],['BÊN NHẬN','(Ký, ghi rõ họ tên)',recipient]]
  };
}

export type DraftContent = {document_type:string; mode:string; generation_kind:string;
  revision_id?:string; source_digest?:string;
  formal?: ReturnType<typeof handoverLayout>;
  signers?: [string,string][];
  template_version:string; facts_digest:string; title:string; notice:string; blocks:DraftBlock[]};

export function draftContentDigest(draft: DraftContent) {
  // Fixed field order; review status and object-key order are not document content.
  const content=['vanban-draft-v1',draft.document_type,draft.mode,draft.generation_kind,
    draft.template_version,draft.facts_digest,draft.title,draft.notice,
    draft.blocks.map(block=>block.kind==='table'
      ? [block.kind,block.headers,block.rows] : [block.kind,block.text])];
  const f = draft.formal;
  if (draft.revision_id) content.push(JSON.stringify([draft.revision_id,draft.source_digest]));
  if (draft.signers) content.push(JSON.stringify(draft.signers));
  const reviewed = f ? [...content, f.national, f.motto, f.number, f.signatures, f.unit, f.subject] : content;
  return createHash('sha256').update(JSON.stringify(reviewed)).digest('hex');
}

export const formalTemplate='handover-formal-v1';

export function formalHandover(facts:HandoverFacts,notes:string[],style?:'polite'|'short') {
  const [year, month, day] = facts.handover_date.split('-');
  const { delivering_party: from, receiving_party: to } = facts;
  const details = handoverDetails(facts);
  const sentence = (value: string) => /[.!?…]$/u.test(value) ? value : value + '.';
  const party = (label: string, person: typeof from): DraftBlock[] => [
    {kind:'heading', text:label},
    {kind:'paragraph', text:'Họ và tên: ' + person.name + '; chức vụ: ' + sentence(person.role)},
    {kind:'paragraph', text:'Đơn vị: ' + sentence(person.organization)},
    ...details.party(person)
  ];
  const time=facts.handover_time ? 'vào lúc '+details.time+', ' : '';
  const where=`ngày ${day} tháng ${month} năm ${year}, tại ${facts.place}`;
  const opening=style==='short' ? `Ngày ${day}/${month}/${year}, ${time}tại ${facts.place}, hai bên gồm:`
    : 'Hôm nay, '+time+where+(style==='polite'?', các bên có tên sau đây cùng lập biên bản bàn giao thiết bị:':', chúng tôi gồm:');
  const blocks: DraftBlock[] = [
    {kind:'paragraph', text:opening},
    ...party('I. BÊN GIAO', from), ...party('II. BÊN NHẬN', to),
    {kind:'heading', text:'III. NỘI DUNG BÀN GIAO'},
    {kind:'paragraph', text:'Hai bên lập biên bản giao nhận thiết bị sau đây:'},
    {kind:'table', headers:[...equipmentColumns],
      rows:facts.items.map((item,i)=>[String(i+1),item.name,item.asset_id,item.serial,item.unit,String(item.quantity),item.condition])},
    ...details.items,
    {kind:'paragraph', text:'Mục đích sử dụng: ' + sentence(facts.purpose)},
    ...notes.map(text=>({kind:'paragraph' as const,text})),
    ...(facts.loan_duration?[{kind:'paragraph' as const,text:'Thời hạn mượn: '+facts.loan_duration+' kể từ '+sentence(facts.loan_start!)}]:[]),
    {kind:'heading', text:'IV. TRÁCH NHIỆM CỦA CÁC BÊN'},
    {kind:'paragraph', text:sentence(facts.responsibilities)},
    ...details.distribution
  ];
  return {
    title:'BIÊN BẢN', notice:'Bản mẫu dùng dữ liệu giả định, không dùng để ký kết.',
    formal:handoverLayout(from.organization.toUpperCase(),facts.document_number,from.name,to.name),
    blocks
  };
}

export function buildHandoverDraft(input: unknown, formal=false) {
  const result = validateHandoverInput(input);
  if (!result.success) return result;
  const facts = result.data;
  const details = handoverDetails(facts);
  // Section order/field-only narrative adapted from prototype render.ts/schema.ts at c4d79c1.
  const blocks: DraftBlock[] = [
    { kind: 'paragraph', text: `Số biên bản: ${facts.document_number}` },
    { kind: 'paragraph', text: `Ngày bàn giao: ${facts.handover_date.split('-').reverse().join('/')} — Địa điểm: ${facts.place}` },
    { kind: 'paragraph', text: `Tính chất giao nhận (theo khai báo): ${handoverIntentLabels[facts.handover_intent]}` },
    ...(facts.handover_time ? [{kind:'paragraph' as const,text:'Giờ bàn giao: '+details.time}] : []),
    { kind: 'heading', text: 'Các bên bàn giao' },
    ...([['Bên giao', facts.delivering_party], ['Bên nhận', facts.receiving_party]] as const)
      .flatMap(([label, party]) => [{ kind: 'paragraph' as const, text: `${label}: ${party.name} — ${party.role}; đơn vị: ${party.organization}.` }, ...details.party(party)]),
    { kind: 'heading', text: 'Thiết bị bàn giao' },
    { kind: 'table', headers: ['Mã tài sản', 'Thiết bị', 'Số serial', 'Số lượng', 'Đơn vị', 'Tình trạng'],
      rows: facts.items.map(item => [item.asset_id, item.name, item.serial, String(item.quantity), item.unit, item.condition]) },
    ...details.items,
    { kind: 'heading', text: 'Mục đích do người lập cung cấp' },
    { kind: 'paragraph', text: facts.purpose },
    ...(facts.loan_duration ? [{ kind: 'paragraph' as const,
      text: 'Thời hạn mượn: '+facts.loan_duration+' kể từ '+facts.loan_start }] : []),
    { kind: 'heading', text: 'Trách nhiệm do người lập cung cấp' },
    { kind: 'paragraph', text: facts.responsibilities },
    ...details.distribution,
  ];
  const draft = {
    document_type: 'device_handover' as const,
    status: 'review_required' as const,
    mode: 'demo' as const,
    generation_kind: 'deterministic' as const,
    template_version: controlledTemplates.device_handover.version,
    facts_digest: createHash('sha256').update(JSON.stringify(facts)).digest('hex'),
    title: controlledTemplates.device_handover.title,
    notice: 'BẢN NHÁP DEMO — theo mẫu, chưa dùng AI. Chưa đối chiếu nguồn pháp lý; chỉ dùng dữ liệu giả để demo.',
    blocks,
    ...(formal ? {template_version:formalTemplate,
      ...formalHandover(facts,['Hình thức bàn giao: '+handoverIntentLabels[facts.handover_intent]+'.'])} : {}),
  };
  return {success:true as const,draft:{...draft,draft_digest:draftContentDigest(draft)}};
}
