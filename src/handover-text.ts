import { z } from 'zod';

// XML 1.0 Char range: https://www.w3.org/TR/xml/#charsets.
// Check before trim: never erase forbidden characters or replace lone surrogates.
const forbidden = /[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;
export const handoverTextSchema = z.string().refine(value => !forbidden.test(value), {
  message:'Văn bản chứa ký tự không thể xuất Word.',params:{kind:'invalid_text'},
}).pipe(z.string().trim().min(1).max(2000).refine(
  value => !value || /[^\s\p{Default_Ignorable_Code_Point}]/u.test(value),
  {message:'Cần nhập ký tự hiển thị.',params:{kind:'invalid_text'}}
));
