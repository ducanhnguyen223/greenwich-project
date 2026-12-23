import { z } from 'zod';
import { ProviderError, type AiProvider } from './provider.ts';

// Transport and byte limits adapted from VanBanAI prototype src/model.ts (fff3ae4).
const responseSchema = z.object({
  choices: z.tuple([z.object({
    finish_reason: z.literal('stop'),
    message: z.object({ role: z.literal('assistant'), content: z.string().refine(s => !!s.trim()) })
  })])
});

async function readCompletion(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw new ProviderError('invalid_response');
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    bytes += chunk.value.byteLength;
    if (bytes > 250_000) {
      await reader.cancel().catch(() => {});
      throw new ProviderError('invalid_response');
    }
    chunks.push(chunk.value);
  }
  try {
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    return responseSchema.parse(JSON.parse(raw)).choices[0].message.content;
  } catch {
    throw new ProviderError('invalid_response');
  }
}

export function createDeepSeek(apiKey: string | undefined, transport: typeof fetch = fetch): AiProvider {
  if (!apiKey || !/^[!-~]+$/.test(apiKey)) throw new ProviderError('configuration');
  return {
    async generate({ system, input, json }) {
      if (!system?.trim() || !input?.trim()) throw new ProviderError('invalid_input');
      const signal = AbortSignal.timeout(90_000);
      try {
        const response = await transport('https://api.deepseek.com/chat/completions', {
          method: 'POST', redirect: 'error', signal,
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
          body: JSON.stringify({
            model: 'deepseek-flash', max_tokens: 2500, stream: false, thinking: { type: 'disabled' },
            ...(json ? { response_format: { type: 'json_object' } } : {}),
            messages: [{ role: 'system', content: system }, { role: 'user', content: input }]
          })
        });
        if (!response.ok) {
          await response.body?.cancel().catch(() => {});
          const status = response.status;
          throw new ProviderError(status === 401 ? 'authentication' : status === 429 ? 'rate_limit'
            : status >= 500 ? 'unavailable' : 'rejected');
        }
        return await readCompletion(response);
      } catch (error) {
        if (error instanceof ProviderError) throw error;
        const timeout = signal.aborted || (error instanceof Error && error.name === 'TimeoutError');
        throw new ProviderError(timeout ? 'timeout' : 'network');
      }
    }
  };
}
