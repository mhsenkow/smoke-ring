/**
 * Pluggable AI transport stub (Phase 5).
 * Providers: canned fallback (default) | user key | proxy.
 * The LLM proposes; the sim disposes.
 */

export type AiProviderKind = 'fallback' | 'user-key' | 'proxy';

export interface AiMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AiRequest {
  messages: AiMessage[];
  /** Optional channel tag for caching / fallback tables. */
  channel?: string;
}

export interface AiResponse {
  text: string;
  /** Parsed structured block if present; validated later. */
  structured?: unknown;
  fromFallback: boolean;
}

export interface AiProvider {
  readonly kind: AiProviderKind;
  complete(request: AiRequest): Promise<AiResponse>;
}

/** Offline canned responses — always available. */
export class FallbackProvider implements AiProvider {
  readonly kind = 'fallback' as const;

  async complete(request: AiRequest): Promise<AiResponse> {
    const channel = request.channel ?? 'general';
    const text =
      FALLBACKS[channel] ??
      '…signal degraded. Discipline cannot advise at this time.';
    return { text, fromFallback: true };
  }
}

const FALLBACKS: Record<string, string> = {
  kendy:
    'This is Kendy. Comm link is offline — running on recorded counsel. ' +
    'Correct your orbit before the air thins. East takes you Out.',
  cassette: 'The cassette hisses. Whatever knowledge it held is lost to static.',
  diplomacy: 'The envoy waits in silence. Words will not travel without the Voice.',
  chronicle: 'The year passed. The tribe remembers, even if the Log does not write.',
  general: '…signal degraded. Discipline cannot advise at this time.',
};

/**
 * Single-queue client. 1 concurrent call. Phase 5 adds budget + zod validation.
 */
export class AiClient {
  private provider: AiProvider;
  private queue: Promise<void> = Promise.resolve();
  private inflight = false;

  constructor(provider: AiProvider = new FallbackProvider()) {
    this.provider = provider;
  }

  setProvider(provider: AiProvider): void {
    this.provider = provider;
  }

  get providerKind(): AiProviderKind {
    return this.provider.kind;
  }

  async request(req: AiRequest): Promise<AiResponse> {
    const run = this.queue.then(async () => {
      this.inflight = true;
      try {
        return await this.provider.complete(req);
      } finally {
        this.inflight = false;
      }
    });
    // Keep the chain alive even if a caller ignores the rejection
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  get busy(): boolean {
    return this.inflight;
  }
}

export const aiClient = new AiClient();
