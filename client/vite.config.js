import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, searchForWorkspaceRoot } from 'vite';
import react from '@vitejs/plugin-react';

// /shared (repo root) holds the pure formulas the server also uses.
// The client imports them as '@shared/...'.
const sharedDir = fileURLToPath(new URL('../shared', import.meta.url));

// Local dev: the browser calls /api and /health on the Vite origin and Vite
// forwards them to the Express server, so no CORS is needed locally.
// Production: VITE_API_URL points the built app at the deployed API.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const target = env.DEV_API_PROXY_TARGET || 'http://localhost:4000';
  return {
    plugins: [react()],
    resolve: { alias: { '@shared': sharedDir } },
    server: {
      port: 5173,
      proxy: { '/api': target, '/health': target },
      // The dev server only serves files inside allowed folders: the client
      // itself plus /shared.
      fs: { allow: [searchForWorkspaceRoot(process.cwd()), sharedDir] },
    },
  };
});
