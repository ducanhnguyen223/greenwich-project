import { z } from 'zod';
import { handoverTextSchema as text } from './handover-text.ts';

// Item contract adapted from the local VanBanAI prototype, src/schema.ts at c4d79c1.

export const maxHandoverItems = 30;
export const handoverItemsSchema = z.array(z.strictObject({
  asset_id: text,
  name: text,
  serial: text,
  quantity: z.number().int().positive().max(100000),
  unit: text,
  condition: text,
  accessories: text.optional(), appearance: text.optional(),
})).min(1).max(maxHandoverItems).superRefine((items, ctx) => {
  // Duplicate rule adapted from prototype src/schema.ts at c4d79c1, with array-relative paths.
  const seen = new Set<string>();
  items.forEach((item, index) => {
    const key = item.asset_id.replace(/\p{Default_Ignorable_Code_Point}/gu,'').normalize('NFC').trim().toLocaleUpperCase('vi-VN');
    if (seen.has(key)) {
      ctx.addIssue({ code: 'custom', path: [index, 'asset_id'], message: 'Mã tài sản bị lặp' });
    }
    seen.add(key);
  });
});
