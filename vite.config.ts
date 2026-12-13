import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { datasheetsPlugin } from './server/datasheets.ts';

// jsPDF's optional dependencies, never used by CryoSchem (see src/render/optionalDepStub.ts).
const stub = fileURLToPath(new URL('./src/render/optionalDepStub.ts', import.meta.url));

// Every build ships the licence and the third-party notices (the Arimo font's OFL requires its licence text).
const licenceFiles: Plugin = {
  name: 'licence-files',
  apply: 'build',
  generateBundle() {
    for (const f of ['LICENSE', 'THIRD-PARTY-NOTICES.md']) this.emitFile({ type: 'asset', fileName: f === 'LICENSE' ? 'LICENSE.txt' : f, source: readFileSync(f) });
  },
};

// `npm run build:single` produces one self-contained dist/index.html (handy for sharing a preview).
export default defineConfig(({ mode }) => ({
  plugins: mode === 'single' ? [react(), viteSingleFile(), datasheetsPlugin(), licenceFiles] : [react(), datasheetsPlugin(), licenceFiles],
  // PDFs written into datasheets/ must not trigger reloads.
  server: { watch: { ignored: ['**/datasheets/**'] } },
  resolve: { alias: { html2canvas: stub, canvg: stub, dompurify: stub } },
  test: { include: ['src/**/*.test.ts', 'server/**/*.test.ts'] },
}));
