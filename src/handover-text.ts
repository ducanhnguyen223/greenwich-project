import { z } from 'zod';

// XML 1.0 Char range: https://www.w3.org/TR/xml/#charsets.
// Check before trim: never erase forbidden characters or replace lone surrogates.
const forbidden = /[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;
const boundedText = (max:number) => z.string().refine(value => !forbidden.test(value), {
  message:'Văn bản chứa ký tự không thể xuất Word.',params:{kind:'invalid_text'},
}).pipe(z.string().trim().min(1).max(max).refine(
  value => !value || /[^\s\p{Default_Ignorable_Code_Point}]/u.test(value),
  {message:'Cần nhập ký tự hiển thị.',params:{kind:'invalid_text'}}
));
export const handoverTextSchema = boundedText(2000);
export const conversationText = boundedText(8000);

// Match whole uncertainty replies only, never substrings of real names or prose.
function pending(value:string) {
  const s=value.normalize('NFC').replace(/\p{Default_Ignorable_Code_Point}/gu,'').trim().replace(/\s+/gu,' ')
    .replace(/^(?:tên |họ tên )?(?:người nhận|người giao|bên nhận|bên giao|người đại diện|đơn vị|công ty)(?: *: *| )/iu,'')
    .replace(/[.!?…]+$/u,'').trim();
  return !s || /^(?:tbd|n\/a|unknown|-+|ai nhận|ai giao|là ai|đang cập nhật|sẽ bổ sung sau)$/iu.test(s)
    || /^(?:vẫn |hiện )?(?:chưa (?:chốt|xác định|quyết định|có)|(?:chưa|không) (?:biết|rõ|có thông tin))(?: tên| là ai| ai nhận| ai giao| người nhận| người giao)?$/iu.test(s);
}

export const partyIdentity = handoverTextSchema.refine(v=>!pending(v),{params:{kind:'pending_identity'}});

export function pendingIdentity(field:string,value:string) {
  return /^(?:(?:receiving|delivering)_party\.(?:name|organization)|(?:provider|customer)\.(?:legal_name|representative))$/.test(field)
    && pending(value);
}

// Only mutate newly parsed flat answers, not the caller's conversation state.
export function omitPending<T extends Record<string,string|undefined>>(answers:T) {
  for (const [field,value] of Object.entries(answers))
    if (value && pendingIdentity(field,value)) delete answers[field];
  return answers;
}
