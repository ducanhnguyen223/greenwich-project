import { buildHandoverDraft } from '../handover-draft.ts';
import { validateHandoverInput } from '../handover-input.ts';
import { prepareHandover } from './candidate.ts';
import { retrieveFixture } from './evidence.ts';
import type { AiProvider } from './provider.ts';

// Adapted from prototype validateAIDraft at c4d79c1. Never normalize the displayed text.
function canonical(text: string) {
  return text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}

// Limited Vietnamese handover equivalences. Preserve negation, modifiers and exceptions.
function comparisonKey(text: string) {
  return canonical(text)
    .replace(/^(giao|cấp|bàn giao) (.+?) để (?:sử dụng trong|phục vụ) /u, '$2 phục vụ ')
    .replace(/ (?:được cấp|được giao) (?:để )?phục vụ /gu, ' phục vụ ')
    .replace(/ (?:việc giao nhận )?không (?:làm thay đổi chủ|chuyển giao quyền) sở hữu$/u,
      ' không chuyển quyền sở hữu');
}

export async function reviewSupplement(input: unknown, topic: string, provider: AiProvider) {
  const validated = validateHandoverInput(input);
  if (!validated.success) return { status: 'needs_input' as const, errors: validated.errors };
  const facts = validated.data;
  const evidence = retrieveFixture(facts.handover_intent, topic);
  if (!evidence?.answerable) return { status: 'no_evidence' as const };
  const { id, quote } = evidence;
  const result = await prepareHandover(facts, [{ id, quote }], provider);
  if (result.status !== 'candidate') return result;
  const { clauses, questions, suggestions } = result.candidate;
  if (questions.length) return { status: 'needs_input' as const, questions };
  if (!clauses.length) return { status: 'abstained' as const };
  const clause = clauses[0];
  if (clauses.length !== 1 || clause.evidence !== id) {
    return { status: 'blocked' as const, reason: 'reference' };
  }
  for (const field of ['purpose', 'responsibilities'] as const) {
    if (comparisonKey(facts[field]) === comparisonKey(clause.text)) {
      return { status: 'blocked' as const, reason: 'duplicate', field };
    }
  }
  // Extractive demo: even a plausible paraphrase cannot be promoted to a quotation.
  if (clause.text !== quote) return { status: 'blocked' as const, reason: 'unsupported_text' };
  const draft = buildHandoverDraft(facts);
  if (!draft.success) return { status: 'needs_input' as const, errors: draft.errors };
  return { status: 'review_required' as const, draft: draft.draft, evidence, suggestions };
}
