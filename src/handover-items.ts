import { z } from 'zod';

// Item contract adapted from the local VanBanAI prototype, src/schema.ts at c4d79c1.
const text = z.string().trim().min(1).max(2000);

export const handoverItemsSchema = z.array(z.strictObject({
  asset_id: text,
  name: text,
  serial: text,
  quantity: z.number().int().positive().max(100000),
  unit: text,
  condition: text,
})).min(1).max(30);
