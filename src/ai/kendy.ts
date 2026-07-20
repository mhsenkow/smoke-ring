/**
 * Offline Kendy counsel — state-aware canned replies + structured suggestions.
 * The LLM proposes; the sim disposes. Live providers plug in later.
 */

import type { AiMessage, AiRequest, AiResponse, AiProvider } from './aiClient';
import { digestGameState, type DigestInput } from './digest';

export interface KendySuggestion {
  id: string;
  label: string;
}

export interface KendyReply {
  text: string;
  suggestions: KendySuggestion[];
  fromFallback: boolean;
}

/** Parse optional trailing JSON: {"suggest":[{"id":"...","label":"..."}]} */
export function parseKendyStructured(text: string): {
  body: string;
  suggestions: KendySuggestion[];
} {
  const match = text.match(/\{[\s\S]*"suggest"[\s\S]*\}\s*$/);
  if (!match) return { body: text.trim(), suggestions: [] };
  try {
    const json = JSON.parse(match[0]!) as {
      suggest?: Array<{ id?: string; label?: string }>;
    };
    const suggestions = (json.suggest ?? [])
      .filter((s) => s.id && s.label)
      .map((s) => ({ id: String(s.id), label: String(s.label) }));
    const body = text.slice(0, match.index).trim();
    return { body, suggestions };
  } catch {
    return { body: text.trim(), suggestions: [] };
  }
}

export function buildKendyFallbackReply(digest: DigestInput): KendyReply {
  const suggestions: KendySuggestion[] = [];
  const parts: string[] = [];

  parts.push('Kendy / Discipline — recorded counsel (comm link offline).');

  if (digest.tree.snapped) {
    parts.push(
      'Your tree has snapped. Cling to the occupied half. Do not chase the drifting remnant without a craft.',
    );
    suggestions.push({
      id: 'secure-pad',
      label: 'Secure the pad — cisterns and hut walls first',
    });
  } else if (digest.tree.integrity < 30) {
    parts.push(
      `Trunk integrity is critical (${digest.tree.integrity.toFixed(0)}). Douse fires and stop overbuilding the midtrunk before it snaps.`,
    );
    suggestions.push({ id: 'douse-fire', label: 'Fight tuft fire / protect integrity' });
  }

  if (Math.abs(digest.tree.orbitOffset) > 6) {
    parts.push(
      `Orbit offset ${digest.tree.orbitOffset.toFixed(1)} — air will thin. Correct toward Ring median when you can steer.`,
    );
    suggestions.push({
      id: 'watch-orbit',
      label: 'Watch orbit offset; prepare migration later',
    });
  }

  if (digest.tree.hydration < 25) {
    parts.push('Hydration failing. Harpoon ponds (H) and fill cisterns — drought kills foliage.');
    suggestions.push({ id: 'harpoon-pond', label: 'Harpoon a pond and fill cisterns' });
  } else if (digest.colony.water < 5 && digest.colony.cisterns > 0) {
    parts.push('Cisterns are nearly dry. Capture water before the next drought tick.');
    suggestions.push({ id: 'fill-cistern', label: 'Haul pond water into cisterns' });
  }

  if (digest.sky.fire >= 5) {
    parts.push(`Fire count ${digest.sky.fire}. A burning tuft can doom the tree — dig or water it now.`);
  }

  if (digest.colony.food < 8) {
    parts.push('Food stores are low. Set hunters and gardeners before hunger collapses the tribe.');
    suggestions.push({ id: 'forage', label: 'Forage / hunt to restock the pile' });
  }

  if (suggestions.length === 0) {
    parts.push(
      'Vitals are stable enough. Expand the pad, keep cisterns wet, and learn the rhyme with the wing pod.',
    );
    suggestions.push({
      id: 'expand-home',
      label: 'Expand plaza / gardens while the tip is calm',
    });
    suggestions.push({
      id: 'fly-rhyme',
      label: 'Practice East-thrust → rises Out (wing pod)',
    });
  }

  parts.push('East takes you Out. I prefer a unified Ring — do not waste mass on Worldfall fantasies.');

  const text =
    parts.join(' ') +
    '\n' +
    JSON.stringify({
      suggest: suggestions.slice(0, 3),
    });

  return { text, suggestions: suggestions.slice(0, 3), fromFallback: true };
}

/**
 * State-aware fallback provider for the kendy channel.
 * Other channels keep short static lines.
 */
export class KendyAwareFallbackProvider implements AiProvider {
  readonly kind = 'fallback' as const;
  private digest: DigestInput | null = null;

  setDigest(d: DigestInput | null): void {
    this.digest = d;
  }

  async complete(request: AiRequest): Promise<AiResponse> {
    const channel = request.channel ?? 'general';
    if (channel === 'kendy' && this.digest) {
      const reply = buildKendyFallbackReply(this.digest);
      const { body, suggestions } = parseKendyStructured(reply.text);
      return {
        text: body,
        structured: { suggest: suggestions },
        fromFallback: true,
      };
    }
    const staticMap: Record<string, string> = {
      kendy:
        'This is Kendy. Comm link is offline — running on recorded counsel. Correct your orbit before the air thins.',
      cassette: 'The cassette hisses. Whatever knowledge it held is lost to static.',
      diplomacy: 'The envoy waits in silence. Words will not travel without the Voice.',
      chronicle: 'The year passed. The tribe remembers, even if the Log does not write.',
      general: '…signal degraded. Discipline cannot advise at this time.',
    };
    return {
      text: staticMap[channel] ?? staticMap.general!,
      fromFallback: true,
    };
  }
}

export function formatDigestForPrompt(d: DigestInput): string {
  return digestGameState(d);
}

export function lastUserText(messages: AiMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]!.role === 'user') return messages[i]!.content;
  }
  return '';
}
