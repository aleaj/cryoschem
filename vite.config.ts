import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { datasheetsPlugin } from './server/datasheets.ts';

// jsPDF's optional dependencies, never used by CryoSchem (see src/render/optionalDepStub.ts).
const stub = fileURLToPath(new URL('./src/render/optionalDepStub.ts', import.meta.url));

// `npm run build:single` produces one self-contained dist/index.html (handy for sharing a preview).
export default defineConfig(({ mode }) => ({
  plugins: mode === 'single' ? [react(), viteSingleFile(), datasheetsPlugin()] : [react(), datasheetsPlugin()],
  // PDFs written into datasheets/ must not trigger reloads.
  server: { watch: { ignored: ['**/datasheets/**'] } },
  resolve: { alias: { html2canvas: stub, canvg: stub, dompurify: stub } },
  test: { include: ['src/**/*.test.ts', 'server/**/*.test.ts'] },
}));
