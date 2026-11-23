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

export default defineConfig({
  plugins: [versionFile()],
  build: {
    outDir: 'dist',
    emptyOutDir: true
  }
});
