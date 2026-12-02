import react from '@vitejs/plugin-react';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import { pwaServiceWorker } from './src/pwa/vite-plugin'; // P3-02 (Dipanshu)

export default defineConfig(({ mode }) => {
  // The dev proxy follows VITE_API_BASE_URL from .env / .env.local, so the API can run on another port when 3000 is taken.
  const viteEnv = loadEnv(mode, process.cwd(), 'VITE_');
  // VITE_API_PROXY_TARGET lets the page call its own origin (VITE_API_BASE_URL=http://localhost:5173) while the proxy forwards to the API.
  const apiTarget = viteEnv.VITE_API_PROXY_TARGET || viteEnv.VITE_API_BASE_URL || 'http://localhost:3000';
  const proxied = { target: apiTarget, changeOrigin: true };

  return {
    plugins: [react(), pwaServiceWorker()],
    build: {
      chunkSizeWarningLimit: 1500,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules')) {
              if (id.includes('@mui') || id.includes('@emotion')) {
                return 'vendor-mui';
              }
              if (
                id.includes('react') ||
                id.includes('scheduler') ||
                id.includes('@remix-run')
              ) {
                return 'vendor-react';
              }
              if (id.includes('@supabase')) {
                return 'vendor-supabase';
              }
              return 'vendor-misc';
            }
          },
        },
      },
    },
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        '/v1': proxied,
        '/auth': proxied,
        '/public': proxied,
      },
    },
    test: {
      include: ['src/**/*.spec.{ts,tsx}'],
      environment: 'node',
      setupFiles: ['./src/test-setup.ts'],
      onConsoleLog(log) {
        if (log.includes('useLayoutEffect does nothing on the server')) {
          return false;
        }
      },
      // Unit tests use relative API paths and test default MFA enforcement; a developer's .env must not change them.
      env: { VITE_API_BASE_URL: '', VITE_DISABLE_MFA: 'false' },
    },
  };
});
