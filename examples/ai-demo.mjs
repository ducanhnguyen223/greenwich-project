// Offline transport only. No credentials, network, review receipt or file export.
import { readFileSync } from 'node:fs';
import { createDeepSeek } from '../src/ai/deepseek.ts';
import { reviewSupplement } from '../src/ai/review.ts';

const facts = JSON.parse(readFileSync(new URL('./handover.valid.json', import.meta.url)));
const topic = 'lịch sử chỉnh sửa biên bản';
const scenarios = [
  ['Đúng nguồn', facts, topic, 'review_required'],
  ['Thiếu địa điểm', { ...facts, place: '' }, topic, 'needs_input'],
  ['Nguồn không nêu thời hạn', facts, topic + ' lưu bao nhiêu ngày', 'no_evidence'],
  ['Thêm nghĩa vụ', facts, topic, 'blocked', 'Bên nhận phải nộp 500 đồng.'],
  ['Lặp mục đích', facts, topic, 'blocked', facts.purpose]
];

for (const [label, input, query, expected, mutation] of scenarios) {
  let calls = 0;
  const provider = createDeepSeek('offline-only', async (_, options) => {
    calls++;
    const { messages } = JSON.parse(options.body);
    const [passage] = JSON.parse(messages[1].content).evidence;
    const content = JSON.stringify({
      clauses: [{ text: mutation ?? passage.quote, evidence: passage.id, fact: 'handover_intent' }],
      questions: [], suggestions: []
    });
    return Response.json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }] });
  });
  const result = await reviewSupplement(input, query, provider);
  console.log('\n[GIẢ LẬP]', label, '→', result.status, '· lượt mô phỏng:', calls);
  if (result.status !== expected) throw new Error('Unexpected demo outcome');
  if (result.status === 'review_required') {
    console.log(result.draft.title, '·', result.draft.notice);
    for (const block of result.draft.blocks) {
      if (block.kind === 'table') console.table(block.rows.map(row =>
        Object.fromEntries(block.headers.map((header,i) => [header,row[i]]))));
      else console.log(block.text);
    }
    console.log('Tham khảo giả lập, KHÔNG nằm trong file xuất:', result.evidence.quote);
    console.log(result.evidence.id, 'SHA-256:', result.evidence.sha256);
  }
  if (result.errors) for (const error of result.errors) console.log(error.path.join('.'), error.message);
  if (result.reason) console.log(result.reason, result.field ?? '');
}
