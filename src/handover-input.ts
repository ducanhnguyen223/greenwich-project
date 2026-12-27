import { z } from 'zod';
import { handoverPartiesSchema } from './handover-parties.ts';
import { handoverItemsSchema } from './handover-items.ts';
import { handoverDateSchema } from './handover-date.ts';
import { handoverIntentSchema } from './handover-intent.ts';
import { handoverTextSchema as text } from './handover-text.ts';

// Full facts contract adapted from prototype src/schema.ts at c4d79c1.
export function validLoanDuration(value: string) {
  return /^0*[1-9]\d*\s+(?:giờ|ngày|tuần|tháng)$/iu.test(value.normalize('NFC'));
}

const handoverInputSchema = z.strictObject({
  document_number: text, handover_date: handoverDateSchema, place: text,
  handover_intent: handoverIntentSchema, purpose: text, responsibilities: text,
  loan_duration: text.refine(validLoanDuration).optional(), loan_start: text.optional(),
  handover_time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
  copies: z.number().int().positive().optional(),
  copies_delivering: z.number().int().nonnegative().optional(),
  copies_receiving: z.number().int().nonnegative().optional(),
  ...handoverPartiesSchema.shape,
  items: handoverItemsSchema,
});

const messages = {
  copies_conflict: 'Tổng số bản không khớp với số bản hai bên giữ.',
  loan_conflict: 'Chỉ ghi thời hạn mượn và mốc bắt đầu cho trường hợp cho mượn.',
  ownership_conflict: 'Nội dung về quyền sở hữu khác với hình thức bàn giao. Hai bên có chuyển quyền sở hữu không?',
  warranty_conflict: 'Ghi nhận tình trạng và cam kết bảo hành đang bị gộp. Hai bên thỏa thuận bảo hành riêng như thế nào?',
  required: 'Cần cung cấp thông tin này.',
  invalid_type: 'Kiểu dữ liệu không phù hợp.',
  invalid_value: 'Giá trị không nằm trong các lựa chọn hợp lệ.',
  invalid_date: 'Ngày phải đúng YYYY-MM-DD và thực sự tồn tại.',
  invalid_text: 'Văn bản chứa ký tự không thể xuất Word. Hãy nhập lại trường này.',
  duplicate_asset_id: 'Mã tài sản bị lặp trong biên bản.',
  unknown_field: 'Trường này không thuộc dữ liệu biên bản.',
  too_small: 'Giá trị hoặc số lượng chưa đạt mức tối thiểu.',
  too_big: 'Giá trị hoặc số lượng vượt giới hạn cho phép.',
} as const;

export type HandoverInputError = {
  code: keyof typeof messages;
  path: (string | number)[];
  message: string;
};

export type HandoverFacts = z.infer<typeof handoverInputSchema>;

export function checkCopies(facts: Record<string, unknown>): HandoverInputError | undefined {
  const {copies, copies_delivering: from, copies_receiving: to} = facts;
  if (copies === undefined && from === undefined && to === undefined) return;
  for (const key of ['copies','copies_delivering','copies_receiving'] as const) {
    const n = facts[key];
    if (n === undefined) return {code:'required',path:[key],message:messages.required};
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < (key === 'copies' ? 1 : 0))
      return {code:'invalid_value',path:[key],message:messages.invalid_value};
  }
  if (typeof from === 'number' && typeof to === 'number' && copies !== from + to) return {code:'copies_conflict',path:['copies'],
    message:'Biên bản có '+copies+' bản, bên giao giữ '+from+', bên nhận giữ '+to+'. Bạn kiểm tra lại số bản nhé?'};
}

export function validateHandoverInput(input: unknown) {
  const result = handoverInputSchema.safeParse(input);
  if (result.success) {
    const facts = result.data;
    const issue = checkCopies(facts);
    if (issue) return {success:false as const,errors:[issue]};
    if (facts.loan_duration || facts.loan_start) {
      if (facts.handover_intent !== 'temporary_loan')
        return {success:false as const,errors:[{code:'loan_conflict' as const,path:['handover_intent'],message:messages.loan_conflict}]};
      if (!facts.loan_duration || !facts.loan_start)
        return {success:false as const,errors:[{code:'required' as const,path:[facts.loan_duration?'loan_start':'loan_duration'],message:messages.required}]};
    }
    // Only flag explicit conflicts with the selected scope, never infer new terms.
    for (const field of ['purpose','responsibilities'] as const) {
      const clauses = facts[field].normalize('NFC').toLowerCase().split(/[.!?;,\r\n]+/u);
      for (const clause of clauses) {
        const s = clause.replace(/\s+/gu, ' ').trim();
        for (const transfer of s.matchAll(/(?:^| )chuyển (?:giao )?quyền sở hữu/gu)) {
          const denied = /(?:^| )(?:không|chưa)(?: được| có| thực hiện| ghi nhận| thể hiện| làm phát sinh| việc)*$/u.test(s.slice(0, transfer.index));
          if (denied === (facts.handover_intent === 'ownership_transfer'))
            return {success:false as const, errors:[{code:'ownership_conflict' as const, path:[field], message:messages.ownership_conflict}]};
        }
        if (facts.handover_intent === 'internal_use' &&
            /ghi nhận tình trạng.* (?:là|cấu thành) cam kết bảo hành/u.test(s) && !s.includes('không '))
          return {success:false as const, errors:[{code:'warranty_conflict' as const, path:[field], message:messages.warranty_conflict}]};
      }
    }
    return { success: true as const, data: facts };
  }
  const errors = result.error.issues.flatMap<HandoverInputError>(issue => {
    const path = issue.path.map(key => typeof key === 'number' ? key : String(key));
    if (issue.code === 'unrecognized_keys') {
      return issue.keys.map(key => ({
        code: 'unknown_field' as const, path: [...path, key], message: messages.unknown_field,
      }));
    }
    const value = issue.path.reduce<unknown>((node, key) =>
      node !== null && typeof node === 'object' && Object.hasOwn(node, key)
        ? Reflect.get(node, key) : undefined, input);
    let code: keyof typeof messages = 'invalid_value';
    if (issue.code === 'custom' && issue.params?.kind === 'invalid_text') code = 'invalid_text';
    else if (issue.code === 'custom' && issue.params?.kind === 'pending_identity') code = 'required';
    else if (value === undefined || (typeof value === 'string' && !value.trim())) code = 'required';
    else if (issue.code === 'invalid_type') code = 'invalid_type';
    else if (path[0] === 'handover_date') code = 'invalid_date';
    else if (issue.code === 'custom' && path[0] === 'items') code = 'duplicate_asset_id';
    else if (issue.code === 'too_small' || issue.code === 'too_big') code = issue.code;
    return [{ code, path, message: messages[code] }];
  });
  const seen = new Set<string>();
  return { success: false as const, errors: errors.filter(issue => {
    const key = JSON.stringify([issue.code, issue.path]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }) };
}
