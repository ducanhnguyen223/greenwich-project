import { z } from 'zod';

// Contract adapted from the local VanBanAI prototype, src/schema.ts at c4d79c1.
const text = z.string().trim().min(1).max(2000);
const partySchema = z.strictObject({ name: text, role: text, organization: text });

export const handoverPartiesSchema = z.strictObject({
  delivering_party: partySchema,
  receiving_party: partySchema,
});
