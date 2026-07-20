/**
 * OpenAI-compatible chat provider — Ollama (local) and free cloud endpoints.
 * Default: Ollama at http://127.0.0.1:11434/v1
 * Also works with Groq / OpenRouter / LM Studio / any /v1/chat/completions host.
 */

import type { AiMessage, AiProvider, AiProviderKind, AiRequest, AiResponse } from './aiClient';
import { parseKendyStructured } from './kendy';

export const AI_SETTINGS_KEY = 'smoke-ring-ai-settings';

export interface AiEndpointSettings {
  /** Prefer live local/free endpoint when reachable. */
  preferLive: boolean;
  /** Base URL ending before /chat/completions (…/v1). */
  baseUrl: string;
  model: string;
  /** Optional — Ollama ignores; Groq/OpenRouter free tiers need one. */
  apiKey: string;
}

export const DEFAULT_AI_SETTINGS: AiEndpointSettings = {
  preferLive: true,
  baseUrl: 'http://127.0.0.1:11434/v1',
  model: 'llama3.2',
  apiKey: '',
};

export function loadAiSettings(): AiEndpointSettings {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_AI_SETTINGS };
    const raw = localStorage.getItem(AI_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_AI_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AiEndpointSettings>;
    return { ...DEFAULT_AI_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_AI_SETTINGS };
  }
}

export function saveAiSettings(s: AiEndpointSettings): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(AI_SETTINGS_KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

const KENDY_SYSTEM = `You are Kendy, the recorded mind of the seeder ship Discipline, speaking into a crackling Smoke Ring terminal.
You advise a tuft tribe Chairman. Be concise (2–5 sentences). Physics folk wisdom: East takes you Out, Out takes you West, West takes you In, In takes you East.
You prefer Ring unification over Worldfall planet-building, but you never command — only advise.
You may end with a JSON block only: {"suggest":[{"id":"short_id","label":"short action"}]} (0–3 items).
Never claim to execute actions. Never invent free CARMs or miracles.`;

export class OpenAiCompatibleProvider implements AiProvider {
  readonly kind: AiProviderKind = 'user-key';
  private settings: AiEndpointSettings;

  constructor(settings: AiEndpointSettings = loadAiSettings()) {
    this.settings = settings;
  }

  configure(settings: AiEndpointSettings): void {
    this.settings = settings;
  }

  get endpointLabel(): string {
    return `${this.settings.model} @ ${this.settings.baseUrl}`;
  }

  async complete(request: AiRequest): Promise<AiResponse> {
    const url = `${this.settings.baseUrl.replace(/\/$/, '')}/chat/completions`;
    const messages: AiMessage[] = [];
    if (request.channel === 'kendy') {
      messages.push({ role: 'system', content: KENDY_SYSTEM });
    }
    messages.push(...request.messages);

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (this.settings.apiKey.trim()) {
      headers.Authorization = `Bearer ${this.settings.apiKey.trim()}`;
    }

    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: this.settings.model,
        messages,
        temperature: 0.7,
        max_tokens: 450,
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`AI HTTP ${res.status}: ${errText.slice(0, 160)}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content?.trim() ?? '';
    if (!text) throw new Error('Empty model reply');

    const { body, suggestions } = parseKendyStructured(text);
    return {
      text: body || text,
      structured: suggestions.length ? { suggest: suggestions } : undefined,
      fromFallback: false,
    };
  }
}

/** Probe whether a local/free endpoint answers. */
export async function probeAiEndpoint(
  settings: AiEndpointSettings,
  timeoutMs = 600,
): Promise<boolean> {
  const base = settings.baseUrl.replace(/\/$/, '');
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    // Ollama: /api/tags ; OpenAI-compatible: /models
    const probes = [`${base}/models`, base.replace(/\/v1$/, '') + '/api/tags'];
    for (const url of probes) {
      try {
        const headers: Record<string, string> = {};
        if (settings.apiKey.trim()) {
          headers.Authorization = `Bearer ${settings.apiKey.trim()}`;
        }
        const res = await fetch(url, { signal: ctrl.signal, headers });
        if (res.ok) return true;
      } catch {
        /* try next */
      }
    }
    return false;
  } finally {
    clearTimeout(t);
  }
}
