// Avatar personnage unique par client (page « Mon compte »).
// Le personnage est calculé à partir de l'adresse e-mail du compte : deux clients différents ont un personnage
// différent, et le même client retrouve toujours le même sur tous ses appareils. Rien n'est enregistré,
// aucune image à téléverser : tout est dessiné en SVG. Remplace la pastille d'initiales (ex. « CB »).

const SKIN = ['#f6d3b3', '#f2c9a0', '#e8b98d', '#c68b59', '#8d5a3b', '#6b3f26'];
const HAIR = ['#1b1b1f', '#3a2314', '#6b4423', '#b07a2a', '#c9a227', '#a63d2a', '#7b8794', '#3b5bdb'];
const SHIRT = ['#1d4ed8', '#7c3aed', '#0f766e', '#be123c', '#b45309', '#334155', '#0369a1', '#4d7c0f'];
const BG = [
  ['#3986f6', '#19c6e6'], ['#a855f7', '#6366f1'], ['#f97316', '#f59e0b'], ['#10b981', '#14b8a6'],
  ['#ec4899', '#f43f5e'], ['#06b6d4', '#3b82f6'], ['#84cc16', '#22c55e'], ['#8b5cf6', '#d946ef']
];

// Empreinte 32 bits de l'e-mail, puis petit générateur déterministe.
function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed) {
  let s = seed || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; };
}

export function avatarSvg(key) {
  const seed = hash(String(key || 'client').trim().toLowerCase());
  const r = rng(seed);
  const pick = list => list[r() % list.length];
  const skin = pick(SKIN), hair = pick(HAIR), shirt = pick(SHIRT), bg = pick(BG);
  const style = r() % 6, eyes = r() % 3, mouth = r() % 3, glasses = r() % 4 === 0;
  const id = 'nbav' + seed.toString(36);

  const back = style === 1 ? `<path d="M23 46c0-21 10-30 25-30s25 9 25 30v26H64V50H32v22H23z" fill="${hair}"/>`
    : style === 2 ? `<circle cx="48" cy="34" r="26" fill="${hair}"/>` : '';
  const front = style === 0 || style === 1 || style === 3
    ? `<path d="M27 44c0-17 9-25 21-25s21 8 21 25c-5-8-12-11-21-11s-16 3-21 11z" fill="${hair}"/>` : '';
  const bun = style === 3 ? `<circle cx="48" cy="15" r="8" fill="${hair}"/>` : '';
  const cap = style === 5
    ? `<path d="M26 40c0-14 10-21 22-21s22 7 22 21z" fill="${shirt}"/><path d="M26 40h46v5H26z" fill="${shirt}" opacity=".85"/>` : '';

  const eyeSvg = eyes === 0
    ? '<circle cx="40" cy="47" r="2.4" fill="#1b1b1f"/><circle cx="56" cy="47" r="2.4" fill="#1b1b1f"/>'
    : eyes === 1
      ? '<path d="M36.5 48q3.5-4 7 0M52.5 48q3.5-4 7 0" stroke="#1b1b1f" stroke-width="2" fill="none" stroke-linecap="round"/>'
      : '<circle cx="40" cy="47" r="3.2" fill="#1b1b1f"/><circle cx="56" cy="47" r="3.2" fill="#1b1b1f"/><circle cx="41" cy="46" r="1" fill="#fff"/><circle cx="57" cy="46" r="1" fill="#fff"/>';
  const mouthSvg = mouth === 0
    ? '<path d="M41 57q7 6 14 0" stroke="#7a2e2e" stroke-width="2" fill="none" stroke-linecap="round"/>'
    : mouth === 1
      ? '<path d="M44 58h8" stroke="#7a2e2e" stroke-width="2" stroke-linecap="round"/>'
      : '<path d="M42 56q6 10 12 0z" fill="#7a2e2e"/>';
  const glassesSvg = glasses
    ? '<g stroke="#1b1b1f" stroke-width="1.8" fill="none"><circle cx="40" cy="47" r="6.5"/><circle cx="56" cy="47" r="6.5"/><path d="M46.5 47h3"/></g>' : '';

  return `<svg viewBox="0 0 96 96" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">`
    + `<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${bg[0]}"/><stop offset="1" stop-color="${bg[1]}"/></linearGradient></defs>`
    + `<rect width="96" height="96" fill="url(#${id})"/>`
    + `<path d="M12 96c0-19 16-29 36-29s36 10 36 29z" fill="${shirt}"/>`
    + back
    + `<rect x="42" y="58" width="12" height="14" rx="4" fill="${skin}"/>`
    + `<ellipse cx="48" cy="46" rx="20" ry="22" fill="${skin}"/>`
    + front + bun + cap + eyeSvg + mouthSvg + glassesSvg
    + '</svg>';
}

function apply() {
  document.querySelectorAll('.account-avatar:not([data-nbav])').forEach(el => {
    const mail = el.closest('.account-profile')?.querySelector('.account-profile-copy p')?.textContent?.trim();
    el.dataset.nbav = '1';
    el.innerHTML = avatarSvg(mail || el.textContent);
    el.style.padding = '0';
    el.style.overflow = 'hidden';
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', 'Avatar du compte');
    const svg = el.querySelector('svg');
    if (svg) { svg.style.width = '100%'; svg.style.height = '100%'; svg.style.display = 'block'; }
  });
}

if (typeof document !== 'undefined') {
  // La page « Mon compte » est redessinée à chaque changement : on remet l'avatar à chaque fois.
  new MutationObserver(apply).observe(document.documentElement, { childList: true, subtree: true });
  apply();
}
