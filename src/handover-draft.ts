import { createHash } from 'node:crypto';
import { documentTypes } from './document-types.ts';
import { handoverIntentLabels } from './handover-intent.ts';
import { validateHandoverInput } from './handover-input.ts';

export type DraftBlock = { kind: 'heading' | 'paragraph'; text: string }
  | { kind: 'table'; headers: string[]; rows: string[][] };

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
    { kind: 'heading', text: 'Trách nhiệm do người lập cung cấp' },
    { kind: 'paragraph', text: facts.responsibilities },
  ];
  return { success: true as const, draft: {
    document_type: 'device_handover' as const,
    status: 'review_required' as const,
    mode: 'demo' as const,
    generation_kind: 'deterministic' as const,
    template_version: 'handover-demo-v1',
    facts_digest: createHash('sha256').update(JSON.stringify(facts)).digest('hex'),
    title: documentTypes.device_handover,
    notice: 'BẢN NHÁP DEMO — theo mẫu, chưa dùng AI. Chưa đối chiếu nguồn pháp lý; chỉ dùng dữ liệu giả để demo.',
    blocks,
  } };
}
