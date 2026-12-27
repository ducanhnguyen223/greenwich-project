import { z } from 'zod';

// Date-only contract adapted from local prototype src/schema.ts at c4d79c1.
export const handoverDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const day = new Date(value);
  return !Number.isNaN(+day) && day.toISOString().slice(0, 10) === value;
}, 'Ngày không hợp lệ');

// Conversation only. The final schema still checks real calendar dates in ISO form.
export function conversationDate(value:string) {
  const parts=/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(value);
  return parts ? [parts[3],parts[2].padStart(2,'0'),parts[1].padStart(2,'0')].join('-') : value;
}
