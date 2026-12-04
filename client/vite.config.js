import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// Local dev: the browser calls /api and /health on the Vite origin and Vite
// forwards them to the Express server, so no CORS is needed locally.
// Production: VITE_API_URL points the built app at the deployed API.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const target = env.DEV_API_PROXY_TARGET || 'http://localhost:4000';
  return {
    plugins: [react()],
    server: {
      port: 5173,
      proxy: { '/api': target, '/health': target },
    },
  };
});
