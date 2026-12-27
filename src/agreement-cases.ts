import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Db } from 'mongodb';
import { z } from 'zod';
import { previewAgreement } from './agreement-draft.ts';
import { validateAgreementInput } from './agreement-input.ts';

const identityId = z.string().min(1).refine(id => id === id.trim());
const scope = z.strictObject({workspaceId:identityId, ownerId:identityId});
const reference = z.strictObject({caseId:z.string().uuid(), version:z.number().int().positive()});
type Ref = z.infer<typeof reference>;
type Scope = z.infer<typeof scope>;
type Version = Scope & Ref & {_id:string; facts:unknown; draft:unknown; savedAt:Date};

function snapshot(input:unknown, confirmedDigest:string) {
  const facts = validateAgreementInput(input);
  if (!facts.success) throw new Error('invalid_facts');
  const preview = previewAgreement(facts.data, confirmedDigest);
  if (preview.status !== 'review_required') throw new Error('confirmation_required');
  return {facts:facts.data, draft:preview.draft};
}

// Workspace scoping adapted from prototype src/cases.ts (c4d79c1).
// Only a trusted caller supplies the identity, never a request body.
export function agreementCases(db:Db, identity:Scope) {
  const owner = scope.parse(identity);
  const versions = db.collection<Version>('agreement_versions');
  async function open(caseId:string) {
    const id = reference.shape.caseId.parse(caseId);
    const row = await versions.findOne({...owner,caseId:id},{sort:{version:-1}});
    if (!row) return null;
    const ref = reference.parse({caseId:id,version:row.version});
    const {facts_digest} = z.object({facts_digest:z.string()}).parse(row.draft);
    const checked = snapshot(row.facts,facts_digest);
    if (row._id !== id+':'+ref.version || !isDeepStrictEqual(checked.draft,row.draft))
      throw new Error('invalid_snapshot');
    return {ref, status:'confirm_facts' as const, facts:checked.facts, facts_digest};
  }
  async function save(input:unknown, confirmedDigest:string, previous?:Ref) {
    const checked = snapshot(input,confirmedDigest);
    const base = previous === undefined ? undefined : reference.parse(previous);
    if (base && (await open(base.caseId))?.ref.version !== base.version)
      throw new Error('unavailable_version');
    const ref = reference.parse({caseId:base?.caseId ?? randomUUID(), version:(base?.version ?? 0)+1});
    // A simultaneous save from the same base collides on _id; never replace history.
    const result = await versions.insertOne({
      _id:ref.caseId+':'+ref.version, ...owner, ...ref, ...checked, savedAt:new Date()
    });
    if (!result.acknowledged) throw new Error('save_unconfirmed');
    return ref;
  }
  return {open,save};
}
