// Movimento: micro-interazioni, conteggi, celebrazioni. Tutto è decorativo: con
// "riduci movimento" attivo (o API non disponibili) l'interfaccia funziona identica, senza animazioni.

import { prefs } from "./workout/timer.js";

export const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Vibrazione breve (Android/Chrome e app), se l'utente non l'ha spenta nelle preferenze. */
export const haptic = (pattern = 12) => {
  if (!prefs().vibrate) return;
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* non supportata */
  }
};

/** Transizione tra viste con View Transitions API, se presente. */
export function transition(update) {
  if (reducedMotion() || !document.startViewTransition) return update();
  document.startViewTransition(update);
}

/** Animazione d'ingresso a cascata dei blocchi di una vista (solo al cambio pagina). */
export function enter(container) {
  if (reducedMotion()) return;
  container.dataset.anim = "enter";
  clearTimeout(enter.t);
  enter.t = setTimeout(() => delete container.dataset.anim, 1200);
  countUp(container);
}

const fmt = (n, d) => n.toLocaleString("it-IT", { minimumFractionDigits: d, maximumFractionDigits: d });

/** Conta da 0 al valore per gli elementi [data-count] (testo finale già presente: accessibile). */
export function countUp(root) {
  if (reducedMotion()) return;
  root.querySelectorAll("[data-count]").forEach((el) => {
    const target = Number(el.dataset.count);
    if (!Number.isFinite(target) || target === 0) return;
    const decimals = Number(el.dataset.decimals || 0);
    const final = el.textContent;
    const start = performance.now();
    const dur = 750;
    const step = (now) => {
      const t = Math.min(1, (now - start) / dur);
      const eased = 1 - Math.pow(1 - t, 4);
      el.textContent = t < 1 ? fmt(target * eased, decimals) : final;
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

/** Anello di progresso SVG (valore 0..1). Il disegno parte da 0 grazie a CSS (@keyframes ring-draw). */
export function ring(value, { size = 96, stroke = 9, label = "", sub = "", cls = "" } = {}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, value || 0));
  return `<div class="ring ${cls}" data-vars="size:${size}px">
    <svg viewBox="0 0 ${size} ${size}" aria-hidden="true">
      <circle class="ring-track" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-width="${stroke}"/>
      <circle class="ring-value" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-width="${stroke}"
        stroke-dasharray="${c.toFixed(2)}" data-vars="c:${c.toFixed(2)};off:${(c * (1 - v)).toFixed(2)}" stroke-dashoffset="${(c * (1 - v)).toFixed(2)}"/>
    </svg>
    <div class="ring-label"><strong>${label}</strong>${sub ? `<small>${sub}</small>` : ""}</div>
  </div>`;
}
