import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

/**
 * The production build emits into ../static/dist, which FastAPI serves. Keeping
 * one deployable process (FastAPI) is why this is Vite rather than Next.js —
 * there is no second Node runtime to run in production.
 *
 * In development, Vite proxies API calls to FastAPI so the browser sees a single
 * origin and session cookies work without CORS or SameSite exceptions.
 */
const API_TARGET = process.env.VITE_API_TARGET || 'http://127.0.0.1:8000';

const API_ROUTES = [
  '/auth', '/documents', '/document-types', '/conversations', '/ask',
  '/generations', '/comparisons', '/study', '/health', '/privacy',
];

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
  },
  server: {
    port: 5173,
    proxy: Object.fromEntries(
      API_ROUTES.map((route) => [
        route,
        {
          target: API_TARGET,
          changeOrigin: true,
          // SSE must not be buffered by the proxy or streaming appears to hang.
          configure: (proxy: { on: (e: string, cb: (...a: never[]) => void) => void }) => {
            proxy.on('proxyRes', () => undefined);
          },
        },
      ]),
    ),
  },
  build: {
    outDir: '../static/dist',
    emptyOutDir: true,
    sourcemap: true,
  },
});
