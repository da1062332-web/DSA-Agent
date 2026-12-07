// P3-02 installability (owner: Dipanshu). The checks Lighthouse and Chrome apply before offering "Install app", on the files as
// committed: a manifest with a name, start_url, standalone display and 192 and 512 px PNG icons (one maskable), the icons really
// being PNGs of those sizes, index.html linking the manifest and the iOS home-screen tags, and the build emitting /sw.js.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { precacheList, pwaServiceWorker, renderServiceWorker } from './vite-plugin';

const WEB = path.resolve(__dirname, '../..');
const manifest = JSON.parse(readFileSync(path.join(WEB, 'public/manifest.webmanifest'), 'utf8')) as {
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: string;
  theme_color: string;
  background_color: string;
  icons: { src: string; sizes: string; type: string; purpose?: string }[];
};
const pngSize = (file: string) => {
  const b = readFileSync(file);
  expect(b.subarray(1, 4).toString('ascii')).toBe('PNG');
  return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`;
};

describe('P3-02 installable PWA', () => {
  it('TEST-PWA-INSTALL-001 the manifest has what an installable app needs', () => {
    expect(manifest.name).toBeTruthy();
    expect(manifest.short_name.length).toBeLessThanOrEqual(12);
    expect(manifest.start_url.startsWith('/')).toBe(true);
    expect(manifest.scope).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
    const sizes = manifest.icons.filter((i) => i.type === 'image/png').map((i) => i.sizes);
    expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']));
    expect(manifest.icons.some((i) => i.purpose === 'maskable')).toBe(true);
  });

  it('TEST-PWA-INSTALL-002 every icon file exists and is a PNG of the size the manifest says', () => {
    for (const icon of manifest.icons)
      expect(pngSize(path.join(WEB, 'public', icon.src)), icon.src).toBe(icon.sizes);
    expect(pngSize(path.join(WEB, 'public/icons/apple-touch-icon.png'))).toBe('180x180');
  });

  it('TEST-PWA-INSTALL-003 index.html links the manifest, the theme colour and the iOS home-screen tags', () => {
    const html = readFileSync(path.join(WEB, 'index.html'), 'utf8');
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    expect(html).toContain(`<meta name="theme-color" content="${manifest.theme_color}" />`);
    expect(html).toContain('<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />');
    expect(html).toContain('<meta name="apple-mobile-web-app-capable" content="yes" />');
  });

  it('TEST-PWA-INSTALL-004 the build emits /sw.js with its own files to cache, leaving out source maps and large files', () => {
    expect(
      precacheList([
        { fileName: 'assets/index-a.js', size: 1000 },
        { fileName: 'assets/index-a.js.map', size: 1000 },
        { fileName: 'assets/style-b.css', size: 10 },
        { fileName: 'assets/huge.png', size: 9_000_000 },
        { fileName: 'index.html', size: 10 },
      ]),
    ).toEqual(['/assets/index-a.js', '/assets/style-b.css']);
    const template = readFileSync(path.join(__dirname, 'service-worker.js'), 'utf8');
    const a = renderServiceWorker(template, ['/assets/a.js']);
    const b = renderServiceWorker(template, ['/assets/b.js']);
    expect(a).toContain('const PRECACHE = ["/assets/a.js"];');
    expect(a).not.toContain("'__PWA_BUILD__'");
    expect(a).not.toMatch(/= __PWA_PRECACHE__/);
    expect(a.match(/const BUILD = "([0-9a-f]{12})"/)?.[1]).not.toBe(
      b.match(/const BUILD = "([0-9a-f]{12})"/)?.[1],
    );

    const emitted: { fileName: string; source: string }[] = [];
    const plugin = pwaServiceWorker();
    expect(plugin.apply).toBe('build');
    (plugin.generateBundle as unknown as (this: unknown, o: unknown, b: unknown) => void).call(
      { emitFile: (f: { fileName: string; source: string }) => emitted.push(f) },
      {},
      { 'assets/index-a.js': { type: 'chunk', fileName: 'assets/index-a.js', code: 'x' } },
    );
    expect(emitted[0]!.fileName).toBe('sw.js');
    expect(emitted[0]!.source).toContain('"/assets/index-a.js"');
  });

  it('TEST-PWA-INSTALL-005 the icon generator is kept next to the icons it made', () => {
    expect(existsSync(path.join(WEB, 'scripts/gen-pwa-icons.mjs'))).toBe(true);
  });
});
