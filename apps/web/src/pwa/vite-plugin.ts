// P3-02 build step for the service worker (owner: Dipanshu). Emits /sw.js from service-worker.js with the build's id and the list of
// files the build produced, so the installed app can open with no signal. Build only: `npm run dev` registers no worker.
// Node-only: imported by vite.config.ts, never by the app.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

const TEMPLATE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'service-worker.js');

/** The files worth caching for the shell: scripts, styles, fonts and images. Source maps and anything large are left out. */
export function precacheList(files: { fileName: string; size: number }[]): string[] {
  return files
    .filter(
      (f) =>
        /\.(js|css|woff2?|png|svg|ico|webp)$/.test(f.fileName) &&
        f.fileName !== 'sw.js' &&
        f.size <= 3_000_000,
    )
    .map((f) => `/${f.fileName}`)
    .sort();
}

/** The worker source for a build: its id is a hash of the file list, so a new build installs a new worker. */
export function renderServiceWorker(template: string, precache: string[]): string {
  const build = createHash('sha256').update(precache.join('\n')).digest('hex').slice(0, 12);
  return template
    .replace("'__PWA_BUILD__'", JSON.stringify(build))
    .replace('__PWA_PRECACHE__;', `${JSON.stringify(precache)};`);
}

export function pwaServiceWorker(): Plugin {
  return {
    name: 'dsa-pwa-service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      const files = Object.values(bundle).map((f) => ({
        fileName: f.fileName,
        size:
          f.type === 'chunk'
            ? f.code.length
            : typeof f.source === 'string'
              ? f.source.length
              : f.source.byteLength,
      }));
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: renderServiceWorker(readFileSync(TEMPLATE, 'utf8'), precacheList(files)),
      });
    },
  };
}
