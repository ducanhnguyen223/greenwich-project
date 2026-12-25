import { createHash } from 'node:crypto';
import { documentTypes } from './document-types.ts';
import { handoverIntentLabels } from './handover-intent.ts';
import { validateHandoverInput } from './handover-input.ts';

export type DraftBlock = { kind: 'heading' | 'paragraph'; text: string }
  | { kind: 'table'; headers: string[]; rows: string[][] };

export const equipmentColumns = ['STT','Tên thiết bị','Mã tài sản','Số sê-ri','ĐVT','SL','Tình trạng'] as const;

export function handoverLayout(unit:string, number:string, sender:string, recipient:string) {
  return {
    unit, number:'Số: ' + number, subject:'Bàn giao thiết bị',
    national:'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', motto:'Độc lập - Tự do - Hạnh phúc',
    signatures:[['BÊN GIAO','(Ký, ghi rõ họ tên)',sender],['BÊN NHẬN','(Ký, ghi rõ họ tên)',recipient]]
  };
}

export type DraftContent = {document_type:string; mode:string; generation_kind:string;
  formal?: ReturnType<typeof handoverLayout>;
  template_version:string; facts_digest:string; title:string; notice:string; blocks:DraftBlock[]};

export function draftContentDigest(draft: DraftContent) {
  // Fixed field order; review status and object-key order are not document content.
  const content=['vanban-draft-v1',draft.document_type,draft.mode,draft.generation_kind,
    draft.template_version,draft.facts_digest,draft.title,draft.notice,
    draft.blocks.map(block=>block.kind==='table'
      ? [block.kind,block.headers,block.rows] : [block.kind,block.text])];
  const f = draft.formal;
  const reviewed = f ? [...content, f.national, f.motto, f.number, f.signatures, f.unit, f.subject] : content;
  return createHash('sha256').update(JSON.stringify(reviewed)).digest('hex');
}

export function buildHandoverDraft(input: unknown) {
  const result = validateHandoverInput(input);
  if (!result.success) return result;
  const facts = result.data;
  // Section order/field-only narrative adapted from prototype render.ts/schema.ts at c4d79c1.
  const blocks: DraftBlock[] = [
    { kind: 'paragraph', text: `Số biên bản: ${facts.document_number}` },
    { kind: 'paragraph', text: `Ngày bàn giao: ${facts.handover_date.split('-').reverse().join('/')} — Địa điểm: ${facts.place}` },
    { kind: 'paragraph', text: `Tính chất giao nhận (theo khai báo): ${handoverIntentLabels[facts.handover_intent]}` },
    { kind: 'heading', text: 'Các bên bàn giao' },
    ...([['Bên giao', facts.delivering_party], ['Bên nhận', facts.receiving_party]] as const)
      .map(([label, party]) => ({ kind: 'paragraph' as const, text: `${label}: ${party.name} — ${party.role}; đơn vị: ${party.organization}.` })),
    { kind: 'heading', text: 'Thiết bị bàn giao' },
    { kind: 'table', headers: ['Mã tài sản', 'Thiết bị', 'Số serial', 'Số lượng', 'Đơn vị', 'Tình trạng'],
      rows: facts.items.map(item => [item.asset_id, item.name, item.serial, String(item.quantity), item.unit, item.condition]) },
    { kind: 'heading', text: 'Mục đích do người lập cung cấp' },
    { kind: 'paragraph', text: facts.purpose },
    ...(facts.loan_duration ? [{ kind: 'paragraph' as const,
      text: 'Thời hạn mượn: '+facts.loan_duration+' kể từ '+facts.loan_start }] : []),
    { kind: 'heading', text: 'Trách nhiệm do người lập cung cấp' },
    { kind: 'paragraph', text: facts.responsibilities },
  ];
  const draft = {
    document_type: 'device_handover' as const,
    status: 'review_required' as const,
    mode: 'demo' as const,
    generation_kind: 'deterministic' as const,
    template_version: 'handover-demo-v1',
    facts_digest: createHash('sha256').update(JSON.stringify(facts)).digest('hex'),
    title: documentTypes.device_handover,
    notice: 'BẢN NHÁP DEMO — theo mẫu, chưa dùng AI. Chưa đối chiếu nguồn pháp lý; chỉ dùng dữ liệu giả để demo.',
    blocks,
  };
  return {success:true as const,draft:{...draft,draft_digest:draftContentDigest(draft)}};
}
