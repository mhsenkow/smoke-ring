/**
 * Circular ring-map UI — whole torus as a wheel, your tree a glowing mark.
 */

import {
  SECTOR_COUNT,
  factionById,
  type StrategicRing,
} from '../sim/strategicRing';

export interface RingMapApi {
  root: HTMLElement;
  open: () => void;
  close: () => void;
  toggle: () => void;
  isOpen: () => boolean;
  render: (ring: StrategicRing) => void;
}

export function createRingMap(): RingMapApi {
  const root = document.createElement('div');
  root.id = 'ring-map';
  root.className = 'ring-map';
  root.innerHTML = `
    <div class="ring-chrome">
      <div class="ring-title">THE RING — strategic layer</div>
      <button type="button" class="ring-close" aria-label="Close">✕</button>
    </div>
    <canvas class="ring-canvas" width="420" height="420"></canvas>
    <div class="ring-legend"></div>
    <div class="ring-detail"></div>
  `;
  document.getElementById('app')?.appendChild(root);

  const canvas = root.querySelector('.ring-canvas') as HTMLCanvasElement;
  const ctx = canvas.getContext('2d')!;
  const legend = root.querySelector('.ring-legend') as HTMLElement;
  const detail = root.querySelector('.ring-detail') as HTMLElement;
  const closeBtn = root.querySelector('.ring-close') as HTMLButtonElement;

  let latest: StrategicRing | null = null;

  closeBtn.addEventListener('click', () => root.classList.remove('open'));

  canvas.addEventListener('click', (e) => {
    if (!latest) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const y = ((e.clientY - rect.top) / rect.height) * canvas.height;
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    const dx = x - cx;
    const dy = y - cy;
    const ang = Math.atan2(dy, dx);
    let idx = Math.round(((ang + Math.PI) / (Math.PI * 2)) * SECTOR_COUNT) % SECTOR_COUNT;
    if (idx < 0) idx += SECTOR_COUNT;
    const s = latest.sectors[idx]!;
    const f = factionById(latest, s.factionId);
    detail.textContent = `Sector ${idx} · ${f ? f.name : 'unclaimed'} · water ${s.waterAbundance.toFixed(2)} flora ${s.floraRichness.toFixed(2)} fauna ${s.faunaRichness.toFixed(2)}`;
  });

  const render = (ring: StrategicRing) => {
    latest = ring;
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    const rOuter = 175;
    const rInner = 118;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Void
    ctx.fillStyle = 'rgba(6, 12, 20, 0.95)';
    ctx.beginPath();
    ctx.arc(cx, cy, rOuter + 8, 0, Math.PI * 2);
    ctx.fill();

    const step = (Math.PI * 2) / SECTOR_COUNT;
    for (let i = 0; i < SECTOR_COUNT; i++) {
      const s = ring.sectors[i]!;
      const a0 = -Math.PI + i * step;
      const a1 = a0 + step * 1.05;
      const f = factionById(ring, s.factionId);
      const gas = s.gasDensity;
      if (f) {
        ctx.fillStyle = hexRgba(f.color, 0.55 + gas * 0.35);
      } else {
        ctx.fillStyle = `rgba(40, 60, 80, ${0.25 + gas * 0.35})`;
      }
      ctx.beginPath();
      ctx.arc(cx, cy, rOuter, a0, a1);
      ctx.arc(cx, cy, rInner, a1, a0, true);
      ctx.closePath();
      ctx.fill();
    }

    // Player mark
    const pa = -Math.PI + ring.playerSector * step + step * 0.5;
    const pr = (rOuter + rInner) / 2;
    ctx.fillStyle = '#ffe8a0';
    ctx.beginPath();
    ctx.arc(cx + Math.cos(pa) * pr, cy + Math.sin(pa) * pr, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#fff6d0';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(pa) * (pr - 10), cy + Math.sin(pa) * (pr - 10));
    ctx.lineTo(cx + Math.cos(pa) * (pr + 10), cy + Math.sin(pa) * (pr + 10));
    ctx.stroke();

    // Center label
    ctx.fillStyle = 'rgba(200, 220, 240, 0.75)';
    ctx.font = '12px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`Day ${ring.day}`, cx, cy - 4);
    ctx.fillText(`sector ${ring.playerSector}`, cx, cy + 12);

    legend.innerHTML = ring.factions
      .map(
        (f) =>
          `<span class="ring-swatch" style="background:#${f.color.toString(16).padStart(6, '0')}"></span>${f.name}`,
      )
      .join(' · ');
  };

  return {
    root,
    open: () => root.classList.add('open'),
    close: () => root.classList.remove('open'),
    toggle: () => root.classList.toggle('open'),
    isOpen: () => root.classList.contains('open'),
    render,
  };
}

function hexRgba(hex: number, a: number): string {
  const r = (hex >> 16) & 255;
  const g = (hex >> 8) & 255;
  const b = hex & 255;
  return `rgba(${r},${g},${b},${a})`;
}
