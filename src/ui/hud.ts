/**
 * HUD helpers — status text + vitals bar panel.
 */

export function setStatus(html: string): void {
  const el = document.getElementById('status');
  if (el) el.textContent = html;
}

export function formatVec(label: string, x: number, y: number, z: number): string {
  return `${label}  Out=${x.toFixed(1)}  East=${y.toFixed(1)}  Ax=${z.toFixed(1)}`;
}

export function ensureVitalsPanel(): HTMLElement {
  let el = document.getElementById('vitals');
  if (!el) {
    el = document.createElement('div');
    el.id = 'vitals';
    document.getElementById('hud')?.appendChild(el);
  }
  return el;
}

export function setCrisis(msg: string | null): void {
  let el = document.getElementById('crisis');
  if (!el) {
    el = document.createElement('div');
    el.id = 'crisis';
    document.getElementById('hud')?.appendChild(el);
  }
  if (!msg) {
    el.textContent = '';
    el.classList.remove('active');
    return;
  }
  el.textContent = msg;
  el.classList.add('active');
}

export function renderVitalsBars(v: {
  health: number;
  hydration: number;
  integrity: number;
  orbitOffset: number;
  fuel?: number;
  maxFuel?: number;
}): void {
  const el = ensureVitalsPanel();
  const bar = (label: string, value: number, warn: number) => {
    const pct = Math.max(0, Math.min(100, value));
    const cls = pct < warn ? 'low' : '';
    return `<div class="vbar ${cls}"><span>${label}</span><i style="width:${pct}%"></i></div>`;
  };
  let html =
    bar('HP', v.health, 35) +
    bar('H₂O', v.hydration, 25) +
    bar('INT', v.integrity, 40);
  const drift = Math.min(100, Math.abs(v.orbitOffset) * 8);
  html += bar('ORB', 100 - drift, 40);
  if (v.fuel !== undefined && v.maxFuel) {
    html += bar('FUEL', (v.fuel / v.maxFuel) * 100, 25);
  }
  el.innerHTML = html;
}
