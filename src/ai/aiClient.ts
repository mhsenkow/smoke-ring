/**
 * Pluggable AI transport (Phase 5).
 * Cascade: local/free OpenAI-compatible (Ollama, Groq, …) → state-aware canned fallback.
 * The LLM proposes; the sim disposes. No Anthropic dependency.
 */

import { KendyAwareFallbackProvider } from './kendy';
import type { DigestInput } from './digest';
import {
  loadAiSettings,
  OpenAiCompatibleProvider,
  probeAiEndpoint,
  saveAiSettings,
  type AiEndpointSettings,
} from './localProvider';

export type AiProviderKind = 'fallback' | 'user-key' | 'proxy' | 'local';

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
 * Single-queue client. Tries live local/free endpoint, then canned Kendy.
 */
export class AiClient {
  private queue: Promise<void> = Promise.resolve();
  private inflight = false;
  private readonly kendyAware: KendyAwareFallbackProvider;
  private readonly live: OpenAiCompatibleProvider;
  private settings: AiEndpointSettings;
  private liveReachable: boolean | null = null;
  private lastSource: 'live' | 'fallback' = 'fallback';

  constructor() {
    this.kendyAware = new KendyAwareFallbackProvider();
    this.settings = loadAiSettings();
    this.live = new OpenAiCompatibleProvider(this.settings);
  }

  configure(settings: AiEndpointSettings): void {
    this.settings = settings;
    saveAiSettings(settings);
    this.live.configure(settings);
    this.liveReachable = null;
  }

  getSettings(): AiEndpointSettings {
    return { ...this.settings };
  }

  /** Feed latest digest into the offline Kendy provider. */
  setKendyDigest(d: DigestInput | null): void {
    this.kendyAware.setDigest(d);
  }

  get providerKind(): AiProviderKind {
    return this.lastSource === 'live' ? 'local' : 'fallback';
  }

  get lastUsedLive(): boolean {
    return this.lastSource === 'live';
  }

  async refreshProbe(): Promise<boolean> {
    if (!this.settings.preferLive) {
      this.liveReachable = false;
      return false;
    }
    this.liveReachable = await probeAiEndpoint(this.settings);
    return this.liveReachable;
  }

  async request(req: AiRequest): Promise<AiResponse> {
    const run = this.queue.then(async () => {
      this.inflight = true;
      try {
        await delay(req.channel === 'kendy' ? 280 + Math.random() * 220 : 40);

        if (this.settings.preferLive) {
          if (this.liveReachable === null) {
            this.liveReachable = await probeAiEndpoint(this.settings);
          }
          if (this.liveReachable) {
            try {
              const liveRes = await this.live.complete(req);
              this.lastSource = 'live';
              return liveRes;
            } catch {
              this.liveReachable = false;
            }
          }
        }

        this.lastSource = 'fallback';
        return await this.kendyAware.complete(req);
      } finally {
        this.inflight = false;
      }
    });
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

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export const aiClient = new AiClient();
