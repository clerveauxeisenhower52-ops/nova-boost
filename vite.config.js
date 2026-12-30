import { defineConfig } from 'vite';

// Écrit dist/version.txt avec la date du build et la liste des fichiers générés,
// pour vérifier depuis l'extérieur quelle version est réellement servie.
const versionFile = () => ({
  name: 'nova-version-file',
  generateBundle(_, bundle) {
    const files = Object.keys(bundle).sort().join('\n');
    this.emitFile({ type: 'asset', fileName: 'version.txt', source: `build ${new Date().toISOString()}\n${files}\n` });
  }
});

// Le navigateur intégré de Facebook (Android) peut ne pas avoir crypto.randomUUID : le site plantait
// au démarrage. Ce script, placé dans la page avant main.js, l'ajoute seulement quand il manque.
const UUID_FALLBACK = "(function(){var c=window.crypto;if(!c||typeof c.randomUUID==='function'||typeof c.getRandomValues!=='function')return;var f=function(){var b=c.getRandomValues(new Uint8Array(16));b[6]=b[6]&15|64;b[8]=b[8]&63|128;var h=Array.prototype.map.call(b,function(x){return(x+256).toString(16).slice(1)}).join('');return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20)};try{Object.defineProperty(c,'randomUUID',{value:f,configurable:true,writable:true})}catch(e){}})();";

const uuidFallback = () => ({
  name: 'nova-uuid-fallback',
  transformIndexHtml: () => [{ tag: 'script', children: UUID_FALLBACK, injectTo: 'head' }]
});

// Le navigateur de Facebook peut annoncer un grand espace réservé en bas de l'écran : le menu devenait
// trop haut et le bouton de discussion cachait « Compte ». On limite cet espace.
const NAV_FIX = '.bottomnav{bottom:10px!important;padding-bottom:min(max(8px,env(safe-area-inset-bottom)),14px)!important}';

const navFix = () => ({
  name: 'nova-nav-fix',
  transformIndexHtml: () => [{ tag: 'style', children: NAV_FIX, injectTo: 'head' }]
});

// Flex City : même affichage que Free Fire (fourchette de prix en haut, trait, « EFFACER », prix du pack
// choisi sous les packs, 💎 devant le nombre). Les mots « Gold » et « Bucks » sont retirés des boutons :
// l'image les remplace (src/flex-city-style.js). Modifie src/order.js au moment du build, sans toucher au paiement.
// Si order.js change et qu'un repère n'est plus trouvé, le build échoue (le site en ligne reste tel quel).
const FLEX_EDITS = [
  ['|| isFF || isBS || isPUBG || isPoppo;', "|| isFF || isBS || isPUBG || isPoppo || service.code === 'flex_city';"],
  ['const labelHtml = isFF ? ffLabel(p.label) :', "const labelHtml = String(p.code).startsWith('fc-') ? (/💎/.test(p.label) ? '<span style=\"margin-right:5px\">💎</span>' : '') + esc(String(p.label).replace(/💎|Gold$|Bucks$/, '').trim()) : isFF ? ffLabel(p.label) :"]
];

const flexLikeFreeFire = () => ({
  name: 'nova-flex-like-free-fire',
  enforce: 'pre',
  transform(code, id) {
    if (!id.split('?')[0].endsWith('/src/order.js')) return null;
    let out = code;
    for (const [from, to] of FLEX_EDITS) {
      if (!out.includes(from)) this.error('Flex City : repère introuvable dans src/order.js : ' + from);
      out = out.replace(from, () => to);
    }
    return { code: out, map: null };
  }
});

export default defineConfig({
  plugins: [flexLikeFreeFire(), versionFile(), uuidFallback(), navFix()],
  build: {
    outDir: 'dist',
    emptyOutDir: true
  }
});
