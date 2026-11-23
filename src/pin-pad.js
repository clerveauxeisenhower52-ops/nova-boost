import { api, messageFor } from './live.js';

// Écran PIN plein écran avec clavier à 4 chiffres, comme sur Cash Boost (pin.js).
// Le serveur vérifie tout : ce fichier ne fait que l'interface.

const WEAK = new Set(['0123', '1234', '2345', '3456', '4567', '5678', '6789', '3210', '4321', '5432', '6543', '7654', '8765', '9876']);
export const isWeakPin = p => /^(\d)\1{3}$/.test(p) || WEAK.has(p);

const LOCK = '<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';

const CSS = `
#nbPin{position:fixed;inset:0;z-index:2000;display:flex;align-items:center;justify-content:center;padding:max(20px,env(safe-area-inset-top)) 20px max(20px,env(safe-area-inset-bottom));background:radial-gradient(120% 70% at 50% 0%,rgba(57,134,246,.24),transparent 62%),#08090d;color:#f8f8fb;overflow-y:auto;-webkit-overflow-scrolling:touch}
#nbPin .nbp-box{width:100%;max-width:340px;display:flex;flex-direction:column;align-items:center;margin:auto;padding-top:6vh}
#nbPin .nbp-ic{width:72px;height:72px;border-radius:22px;display:grid;place-items:center;margin-bottom:16px;background:rgba(57,134,246,.16);color:#19c6e6;border:1px solid rgba(25,198,230,.3)}
#nbPin .nbp-t{margin:0 0 6px;text-align:center;font:700 22px Inter,system-ui,sans-serif}
#nbPin .nbp-s{margin:0 0 20px;max-width:300px;text-align:center;font-size:14px;line-height:1.45;color:#aeb4c2}
#nbPin .nbp-dots{display:flex;gap:14px;margin:0 0 8px}
#nbPin .nbp-dot{width:16px;height:16px;border-radius:50%;border:2px solid #3a4152;box-sizing:border-box;transition:background .15s ease,border-color .15s ease,transform .22s cubic-bezier(.34,1.56,.64,1)}
#nbPin .nbp-dot.f{background:#3986f6;border-color:#3986f6;transform:scale(1.18)}
#nbPin .nbp-dots.shake{animation:nbpShake .4s}
@keyframes nbpShake{0%,100%{transform:translateX(0)}20%{transform:translateX(-8px)}40%{transform:translateX(8px)}60%{transform:translateX(-5px)}80%{transform:translateX(5px)}}
#nbPin .nbp-msg{min-height:20px;margin:6px 0 14px;text-align:center;font-size:13px;font-weight:600;line-height:1.35;color:#aeb4c2}
#nbPin .nbp-msg.err{color:#ff6b6f}
#nbPin .nbp-pad{display:grid;grid-template-columns:repeat(3,74px);gap:12px 22px;margin:0 0 14px;touch-action:manipulation;-webkit-user-select:none;user-select:none}
#nbPin .nbp-k{width:74px;height:74px;border-radius:50%;border:1px solid #2b3142;background:#141824;color:inherit;font:600 26px Inter,system-ui,sans-serif;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation;padding:0;transition:transform .28s cubic-bezier(.22,1,.36,1),background-color .32s ease,border-color .32s ease,box-shadow .32s ease}
#nbPin .nbp-k:active,#nbPin .nbp-k.hit{transform:scale(.9);background:rgba(57,134,246,.2);border-color:rgba(25,198,230,.45);box-shadow:0 0 18px rgba(25,198,230,.28);transition-duration:.04s}
#nbPin .nbp-k.x{border-color:transparent;background:none;font-size:22px}
#nbPin .nbp-k.x:active,#nbPin .nbp-k.x.hit{border-color:transparent;box-shadow:none}
#nbPin .nbp-k:disabled{opacity:.45}
#nbPin .nbp-links{display:flex;gap:6px 18px;flex-wrap:wrap;justify-content:center}
#nbPin .nbp-link{border:0;background:none;padding:8px 6px;color:#19c6e6;font-size:14px;font-weight:600;font-family:inherit;cursor:pointer}
@media (max-height:640px){#nbPin .nbp-box{padding-top:0}#nbPin .nbp-ic{display:none}#nbPin .nbp-pad{grid-template-columns:repeat(3,62px);gap:9px 18px}#nbPin .nbp-k{width:62px;height:62px;font-size:22px}#nbPin .nbp-s{margin-bottom:12px}}
`;

let overlay = null;
let keyHandler = null;
let keyBound = false;

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

function mount() {
  if (!document.getElementById('nbPinCss')) {
    const style = el('style');
    style.id = 'nbPinCss';
    style.textContent = CSS;
    document.head.append(style);
  }
  if (!keyBound) {
    keyBound = true;
    document.addEventListener('keydown', e => { if (keyHandler) keyHandler(e); });
  }
  if (!overlay) {
    overlay = el('div');
    overlay.id = 'nbPin';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Code PIN');
    document.body.append(overlay);
  }
  return overlay;
}

export function closePinScreen() {
  keyHandler = null;
  if (overlay) { overlay.remove(); overlay = null; }
}

const buzz = () => { try { if (navigator.vibrate) navigator.vibrate(8); } catch { /* sans vibration */ } };

// check(pin) renvoie null (accepté) ou un texte d'erreur affiché sous les points.
// Résultat : { pin } ou { link } quand un lien du bas est choisi.
export function askPad({ title, sub, links = [], check }) {
  return new Promise(resolve => {
    const root = mount();
    root.replaceChildren();
    let v = '', busy = false, done = false;

    const box = el('div', 'nbp-box');
    const ic = el('div', 'nbp-ic');
    ic.innerHTML = LOCK;
    const dwrap = el('div', 'nbp-dots');
    dwrap.setAttribute('role', 'img');
    dwrap.setAttribute('aria-label', 'Code à 4 chiffres');
    const dots = [0, 1, 2, 3].map(() => dwrap.appendChild(el('i', 'nbp-dot')));
    const msg = el('div', 'nbp-msg');
    msg.setAttribute('role', 'status');
    msg.setAttribute('aria-live', 'polite');
    const pad = el('div', 'nbp-pad');
    const keys = [];
    const addKey = (label, k, extra = '') => {
      const b = el('button', 'nbp-k' + extra, label);
      b.type = 'button';
      b.dataset.k = k;
      if (k === 'del') b.setAttribute('aria-label', 'Effacer');
      pad.append(b); keys.push(b);
    };
    for (let n = 1; n <= 9; n++) addKey(String(n), String(n));
    pad.append(el('span'));
    addKey('0', '0');
    addKey('⌫', 'del', ' x');
    const linkRow = el('div', 'nbp-links');
    for (const [id, label] of links) {
      const b = el('button', 'nbp-link', label);
      b.type = 'button';
      b.dataset.l = id;
      linkRow.append(b);
    }
    box.append(ic, el('h2', 'nbp-t', title), el('p', 'nbp-s', sub || ''), dwrap, msg, pad, linkRow);
    root.append(box);

    const say = (t, err) => { msg.textContent = t || ''; msg.className = 'nbp-msg' + (err ? ' err' : ''); };
    const paint = () => dots.forEach((d, i) => d.classList.toggle('f', i < v.length));
    const lock = on => keys.forEach(b => { b.disabled = on; });
    const finish = r => { if (done) return; done = true; keyHandler = null; resolve(r); };

    async function press(k) {
      if (busy || done) return;
      if (k === 'del') { v = v.slice(0, -1); paint(); say(''); return; }
      if (v.length >= 4) return;
      v += k; paint(); say('');
      if (v.length < 4) return;
      busy = true; lock(true);
      let r = null;
      if (check) {
        say('Vérification…');
        try { r = await check(v); } catch { r = 'Connexion impossible. Réessaie.'; }
      }
      if (done) return;
      if (r) {
        say(r, true); v = ''; paint(); busy = false; lock(false);
        dwrap.classList.remove('shake'); void dwrap.offsetWidth; dwrap.classList.add('shake');
        return;
      }
      finish({ pin: v });
    }

    const release = () => keys.forEach(b => b.classList.remove('hit'));
    pad.addEventListener('pointerdown', e => {
      const b = e.target.closest('[data-k]');
      if (!b || b.disabled) return;
      b.classList.add('hit'); buzz(); press(b.dataset.k);
    });
    pad.addEventListener('pointerup', () => setTimeout(release, 70));
    pad.addEventListener('pointercancel', release);
    pad.addEventListener('pointerleave', release);
    // Le « click » ne sert qu'au clavier (detail 0) : le toucher est déjà traité au pointerdown.
    pad.addEventListener('click', e => {
      if (e.detail !== 0) return;
      const b = e.target.closest('[data-k]');
      if (b) press(b.dataset.k);
    });
    linkRow.addEventListener('click', e => {
      const b = e.target.closest('[data-l]');
      if (b && !done) finish({ link: b.dataset.l });
    });
    keyHandler = e => {
      if (/^[0-9]$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') press('del');
    };
  });
}

// Création du PIN : saisie, confirmation, enregistrement. Renvoie { ok: true } ou { logout: true }.
export async function createPinFlow(auth, { logout = true } = {}) {
  const links = logout ? [['logout', 'Se déconnecter']] : [];
  for (;;) {
    const first = await askPad({
      title: 'Crée ton code PIN',
      sub: 'Il protège ton solde : il sera demandé avant chaque achat, transfert ou retrait.',
      links,
      check: p => (isWeakPin(p) ? 'Choisis un code moins évident (pas 1234, pas 1111).' : null)
    });
    if (first.link) { closePinScreen(); return { logout: true }; }
    const second = await askPad({
      title: 'Confirme ton code PIN',
      sub: 'Entre-le une deuxième fois.',
      links: [['back', 'Changer le code']],
      check: async p => {
        if (p !== first.pin) return 'Les deux codes ne sont pas identiques.';
        const r = await api(auth, '/api/pin/set', { method: 'POST', body: { pin: first.pin } });
        if (r.data?.ok || r.data?.status === 'pin_already_set') return null;
        return messageFor(r.data?.status);
      }
    });
    if (second.pin) { closePinScreen(); return { ok: true }; }
  }
}
