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

export default defineConfig({
  plugins: [versionFile(), uuidFallback(), navFix()],
  build: {
    outDir: 'dist',
    emptyOutDir: true
  }
});
