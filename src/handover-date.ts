import { z } from 'zod';

// Date-only contract adapted from local prototype src/schema.ts at c4d79c1.
export const handoverDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const day = new Date(value);
  return !Number.isNaN(+day) && day.toISOString().slice(0, 10) === value;
}, 'Ngày không hợp lệ');
