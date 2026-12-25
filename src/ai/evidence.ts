import { createHash } from 'node:crypto';
import type { z } from 'zod';
import type { handoverIntentSchema } from '../handover-intent.ts';

type Intent = z.infer<typeof handoverIntentSchema>;

// Synthetic passages only. A revision identifies a frozen excerpt, not a legal source.
const passages = [
  { source: 'history', intent: 'internal_use', topic: 'lịch sử chỉnh sửa biên bản',
    quote: 'Mỗi lần chỉnh sửa biên bản tạo một phiên bản mới để truy lại bản trước.' },
  { source: 'inspection', intent: 'internal_use', topic: 'kiểm tra tình trạng thiết bị',
    quote: 'Tình trạng thiết bị được ghi nhận tại thời điểm kiểm tra, không phải cam kết bảo hành.' },
  { source: 'return', intent: 'temporary_loan', topic: 'hoàn trả thiết bị',
    quote: 'Bên nhận hoàn trả thiết bị khi kết thúc sử dụng, trừ khi hai bên có thỏa thuận khác.' }
] as const;

// Search-only normalization adapted from prototype retrieval-ranking.ts (af46e30).
function terms(text: string): string[] {
  return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g,'d').match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function retrieveFixture(intent: Intent, query: string) {
  const wanted = terms(query);
  // "Hoãn trả" (defer) and "hoàn trả" (return) collapse to the same search key.
  // Require an explicit return, not an unaccented guess, even for a single hit.
  const words: string[] = query.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  // A generic overlap such as "thiết bị" must never select a different topic.
  const ranked = passages.filter(p => p.intent === intent &&
    (p.source !== 'return' || words.includes('hoàn'))).map(p => {
    const topic = terms(p.topic);
    return { ...p, topic };
  }).filter(p => p.topic.every(word => wanted.includes(word)))
    .sort((a,b) => b.topic.length - a.topic.length);
  const best = ranked[0];
  if (!best) return null;
  return {
    kind: 'fixture' as const, document_type: 'device_handover' as const,
    // Only the three controlled demo requests are answerable; no open-domain inference.
    answerable: ranked.length === 1 && wanted.join(' ') === best.topic.join(' '),
    id: best.source + ':1', revision: 1, source: best.source, intent, quote: best.quote,
    sha256: createHash('sha256').update(best.quote).digest('hex')
  };
}
