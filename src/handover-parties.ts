import { z } from 'zod';
import { handoverTextSchema as text } from './handover-text.ts';

// Contract adapted from the local VanBanAI prototype, src/schema.ts at c4d79c1.
const partySchema = z.strictObject({ name: text, role: text, organization: text });

export const handoverPartiesSchema = z.strictObject({
  delivering_party: partySchema,
  receiving_party: partySchema,
});
