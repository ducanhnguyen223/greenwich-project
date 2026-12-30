export interface AiProvider {
  generate(request: { system: string; input: string; json?: boolean }): Promise<string>;
}

type Failure = 'configuration' | 'invalid_input' | 'authentication' | 'rate_limit' | 'preview_limit'
  | 'unavailable' | 'rejected' | 'timeout' | 'network' | 'invalid_response'
  | 'draft_format' | 'draft_structure' | 'draft_recipient' | 'draft_markers' | 'review_format';

export class ProviderError extends Error {
  readonly code: Failure;

  constructor(code: Failure) {
    super(code);
    this.code = code;
  }
}
