import { z } from 'zod';
import { handoverTextSchema as text, partyIdentity } from './handover-text.ts';

// Contract adapted from the local VanBanAI prototype, src/schema.ts at c4d79c1.
const partySchema = z.strictObject({
  name: partyIdentity, role: text, organization: partyIdentity,
  address: text.optional(), registration: text.optional(), authority: text.optional(),
});

export const handoverPartiesSchema = z.strictObject({
  delivering_party: partySchema,
  receiving_party: partySchema,
});
