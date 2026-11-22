// Message intégré à l'appli (remplace l'alerte du navigateur).
// main.js (fonction info) cherche #appNotice : s'il existe, il y écrit le message au lieu d'appeler window.alert.
// On crée donc cet élément ici ; il se masque tout seul après quelques secondes ou d'un toucher.
// Affiché en haut, sous l'en-tête, pour ne pas recouvrir la barre du bas ni le bouton de l'assistant.

const SHOW_MS = 6000;

function mountNotice() {
  if (document.getElementById('appNotice')) return;
  const style = document.createElement('style');
  style.textContent = `
#appNotice{position:fixed;left:50%;top:calc(88px + env(safe-area-inset-top));transform:translateX(-50%);z-index:1500;width:min(calc(100% - 32px),420px);box-sizing:border-box;padding:14px 18px;border-radius:18px;border:1px solid #2b426d;background:#12203d;color:#f8f8fb;font:600 14px/1.45 Inter,system-ui,sans-serif;text-align:center;box-shadow:0 10px 30px rgba(0,0,0,.55);cursor:pointer;animation:nbNoticeIn .22s ease-out}
#appNotice[hidden]{display:none}
@keyframes nbNoticeIn{from{opacity:0;transform:translate(-50%,-10px)}to{opacity:1;transform:translate(-50%,0)}}
@media (prefers-reduced-motion:reduce){#appNotice{animation:none}}`;
  document.head.append(style);

  const box = document.createElement('div');
  box.id = 'appNotice';
  box.hidden = true;
  box.setAttribute('role', 'status');
  box.setAttribute('aria-live', 'polite');
  document.body.append(box);

  let timer = null;
  const hide = () => { box.hidden = true; };
  box.addEventListener('click', hide);
  new MutationObserver(() => {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!box.hidden && box.textContent) timer = setTimeout(hide, SHOW_MS);
  }).observe(box, { attributes: true, attributeFilter: ['hidden'], childList: true, characterData: true, subtree: true });
}

if (document.body) mountNotice();
else document.addEventListener('DOMContentLoaded', mountNotice);
