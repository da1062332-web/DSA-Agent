import react from '@vitejs/plugin-react';
import { loadEnv, type ProxyOptions } from 'vite';
import { defineConfig } from 'vitest/config';
import { pwaServiceWorker } from './src/pwa/vite-plugin'; // P3-02 (Dipanshu)

export default defineConfig(({ mode }) => {
  // The dev proxy follows VITE_API_BASE_URL from .env / .env.local, so the API can run on another port when 3000 is taken.
  const viteEnv = loadEnv(mode, process.cwd(), 'VITE_');
  // VITE_API_PROXY_TARGET lets the page call its own origin (VITE_API_BASE_URL=http://localhost:5173) while the proxy forwards to the API.
  const apiTarget = viteEnv.VITE_API_PROXY_TARGET || viteEnv.VITE_API_BASE_URL || 'http://localhost:3000';
  const proxied = { target: apiTarget, changeOrigin: true };
  // VITE_SUPABASE_PROXY_TARGET does for Supabase what VITE_API_PROXY_TARGET does for the API: it lets the page
  // reach it on its own origin (VITE_SUPABASE_URL=http://localhost:5173/supabase-local) instead of 127.0.0.1:54321.
  // A browser that sandboxes origins blocks that direct call, which reads as ERR_BLOCKED_BY_CLIENT with no CORS error.
  // Supabase needs its own prefix because '/auth' already belongs to the API. Dev server only; unset, no route is added.
  const proxy: Record<string, string | ProxyOptions> = {
    '/v1': proxied,
    '/auth': proxied,
    '/public': proxied,
    // The connector portal API (/portal/v1). Without it a portal login on the dev server got index.html for every call (role audit
    // 2026-12-09).
    '/portal/v1': proxied,
    // The platform console API (/platform/v1), for a platform operator signed in on the dev server (same gap, same audit).
    '/platform/v1': proxied,
  };
  const supabaseTarget = viteEnv.VITE_SUPABASE_PROXY_TARGET;
  if (supabaseTarget) {
    proxy['/supabase-local'] = {
      target: supabaseTarget,
      changeOrigin: true,
      rewrite: (requestPath: string) => requestPath.replace(/^\/supabase-local/, ''),
    };
  }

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
              if (id.includes('react') || id.includes('scheduler') || id.includes('@remix-run')) {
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
      proxy,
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
