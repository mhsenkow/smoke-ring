/**
 * Crackling ancient terminal UI for Kendy (Phase 5).
 * Latency is diegetic — teletype reveal + acquisition delay.
 * Link settings: Ollama local or free OpenAI-compatible hosts (no Anthropic).
 */

import type { KendySuggestion } from '../ai/kendy';
import {
  DEFAULT_AI_SETTINGS,
  loadAiSettings,
  type AiEndpointSettings,
} from '../ai/localProvider';

export interface KendyTerminalApi {
  root: HTMLElement;
  open: () => void;
  close: () => void;
  toggle: () => void;
  isOpen: () => boolean;
  setUnlocked: (v: boolean) => void;
  isUnlocked: () => boolean;
  appendSystem: (text: string) => void;
  appendKendy: (text: string, suggestions?: KendySuggestion[]) => void;
  appendUser: (text: string) => void;
  setBusy: (busy: boolean) => void;
  setObjectives: (items: KendySuggestion[]) => void;
  getObjectives: () => KendySuggestion[];
  setLinkStatus: (text: string) => void;
  loadSettingsIntoForm: (s?: AiEndpointSettings) => void;
}

export function createKendyTerminal(opts: {
  onSubmit: (text: string) => void;
  onPickSuggestion?: (s: KendySuggestion) => void;
  onSaveSettings?: (s: AiEndpointSettings) => void | Promise<void>;
}): KendyTerminalApi {
  let unlocked = false;
  const objectives: KendySuggestion[] = [];

  const root = document.createElement('div');
  root.id = 'kendy-terminal';
  root.className = 'kendy-terminal';
  root.innerHTML = `
    <div class="kendy-chrome">
      <div class="kendy-title">DISCIPLINE // VOICE LINK</div>
      <button type="button" class="kendy-close" aria-label="Close">✕</button>
    </div>
    <div class="kendy-lock">Comm relic required — search the out-tuft for the Voice crystal (glowing cube). Walk into it, then press <kbd>K</kbd>.</div>
    <div class="kendy-log" hidden></div>
    <div class="kendy-suggest" hidden></div>
    <div class="kendy-objectives" hidden></div>
    <details class="kendy-settings" hidden>
      <summary>Link settings (local / free)</summary>
      <label>Base URL <input class="kendy-base" spellcheck="false" /></label>
      <label>Model <input class="kendy-model" spellcheck="false" /></label>
      <label>API key (optional) <input class="kendy-key" type="password" placeholder="empty for Ollama" /></label>
      <label class="kendy-check"><input type="checkbox" class="kendy-prefer" /> Prefer live endpoint</label>
      <div class="kendy-settings-row">
        <button type="button" class="kendy-save-settings">Save &amp; probe</button>
        <span class="kendy-link-status">link: unknown</span>
      </div>
      <p class="kendy-hint">Default: Ollama at 127.0.0.1:11434. Free cloud example: Groq base <code>https://api.groq.com/openai/v1</code>, model <code>llama-3.1-8b-instant</code>, paste a free key.</p>
    </details>
    <form class="kendy-form" hidden>
      <input class="kendy-input" maxlength="280" autocomplete="off" placeholder="Ask Kendy…" />
      <button type="submit">Send</button>
    </form>
  `;
  document.getElementById('app')?.appendChild(root);

  const lock = root.querySelector('.kendy-lock') as HTMLElement;
  const log = root.querySelector('.kendy-log') as HTMLElement;
  const suggestEl = root.querySelector('.kendy-suggest') as HTMLElement;
  const objEl = root.querySelector('.kendy-objectives') as HTMLElement;
  const form = root.querySelector('.kendy-form') as HTMLFormElement;
  const input = root.querySelector('.kendy-input') as HTMLInputElement;
  const closeBtn = root.querySelector('.kendy-close') as HTMLButtonElement;
  const settingsEl = root.querySelector('.kendy-settings') as HTMLDetailsElement;
  const baseInput = root.querySelector('.kendy-base') as HTMLInputElement;
  const modelInput = root.querySelector('.kendy-model') as HTMLInputElement;
  const keyInput = root.querySelector('.kendy-key') as HTMLInputElement;
  const preferInput = root.querySelector('.kendy-prefer') as HTMLInputElement;
  const saveSettingsBtn = root.querySelector(
    '.kendy-save-settings',
  ) as HTMLButtonElement;
  const linkStatus = root.querySelector('.kendy-link-status') as HTMLElement;

  const loadSettingsIntoForm = (s?: AiEndpointSettings) => {
    const cfg = s ?? loadAiSettings();
    baseInput.value = cfg.baseUrl || DEFAULT_AI_SETTINGS.baseUrl;
    modelInput.value = cfg.model || DEFAULT_AI_SETTINGS.model;
    keyInput.value = cfg.apiKey;
    preferInput.checked = cfg.preferLive;
  };
  loadSettingsIntoForm();

  const syncUnlockUi = () => {
    lock.hidden = unlocked;
    log.hidden = !unlocked;
    form.hidden = !unlocked;
    settingsEl.hidden = !unlocked;
    objEl.hidden = !unlocked || objectives.length === 0;
    suggestEl.hidden = true;
  };

  const open = () => {
    root.classList.add('open');
    if (unlocked) setTimeout(() => input.focus(), 50);
  };
  const close = () => {
    root.classList.remove('open');
    input.blur();
  };
  const toggle = () => {
    if (root.classList.contains('open')) close();
    else open();
  };

  closeBtn.addEventListener('click', () => close());
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    opts.onSubmit(text);
  });

  saveSettingsBtn.addEventListener('click', () => {
    const next: AiEndpointSettings = {
      preferLive: preferInput.checked,
      baseUrl: baseInput.value.trim() || DEFAULT_AI_SETTINGS.baseUrl,
      model: modelInput.value.trim() || DEFAULT_AI_SETTINGS.model,
      apiKey: keyInput.value,
    };
    void opts.onSaveSettings?.(next);
  });

  const appendLine = (cls: string, text: string) => {
    const row = document.createElement('div');
    row.className = `kendy-line ${cls}`;
    row.textContent = text;
    log.appendChild(row);
    log.scrollTop = log.scrollHeight;
  };

  const renderObjectives = () => {
    objEl.innerHTML = '';
    if (objectives.length === 0) {
      objEl.hidden = true;
      return;
    }
    objEl.hidden = !unlocked;
    const h = document.createElement('div');
    h.className = 'kendy-obj-title';
    h.textContent = 'Pinned counsel';
    objEl.appendChild(h);
    for (const s of objectives) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'kendy-obj';
      b.textContent = s.label;
      b.addEventListener('click', () => opts.onPickSuggestion?.(s));
      objEl.appendChild(b);
    }
  };

  return {
    root,
    open,
    close,
    toggle,
    isOpen: () => root.classList.contains('open'),
    setUnlocked: (v) => {
      unlocked = v;
      syncUnlockUi();
    },
    isUnlocked: () => unlocked,
    appendSystem: (text) => appendLine('sys', text),
    appendUser: (text) => appendLine('user', `> ${text}`),
    appendKendy: (text, suggestions = []) => {
      appendLine('kendy', text);
      suggestEl.innerHTML = '';
      if (suggestions.length === 0) {
        suggestEl.hidden = true;
        return;
      }
      suggestEl.hidden = false;
      for (const s of suggestions) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'kendy-chip';
        b.textContent = `+ ${s.label}`;
        b.addEventListener('click', () => {
          if (!objectives.some((o) => o.id === s.id)) {
            objectives.push(s);
            if (objectives.length > 4) objectives.shift();
            renderObjectives();
          }
          opts.onPickSuggestion?.(s);
        });
        suggestEl.appendChild(b);
      }
    },
    setBusy: (busy) => {
      input.disabled = busy;
      form.classList.toggle('busy', busy);
    },
    setObjectives: (items) => {
      objectives.length = 0;
      objectives.push(...items);
      renderObjectives();
    },
    getObjectives: () => [...objectives],
    setLinkStatus: (text) => {
      linkStatus.textContent = text;
    },
    loadSettingsIntoForm,
  };
}
