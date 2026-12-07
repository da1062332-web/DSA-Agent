import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { AuthBackdrop, AuthPanel, EXIT_MS, FinishLayer, SkyLayer } from './AuthBackdrop';

// Every class that runs a CSS animation must also have a reduced-motion rule that turns it off.
function unguardedAnimations(html: string): string[] {
  const animated = new Set(
    [...html.matchAll(/\.(css-[\w-]+)\{[^}]*?animation:(?!none)[^}]*\}/g)].map((m) => m[1] ?? ''),
  );
  return [...animated].filter(
    (cls) => !new RegExp(`prefers-reduced-motion: reduce\\)\\{\\.${cls}\\{[^}]*animation:none`).test(html),
  );
}

const render = (leaving: boolean) =>
  renderToString(
    <AuthBackdrop leaving={leaving}>
      <AuthPanel>content</AuthPanel>
    </AuthBackdrop>,
  );

describe('AuthBackdrop exit animation', () => {
  it('TEST-AUTH-LOGIN-ANIM-002 while leaving, the panel turns edge-on, the orange form dissolves and clicks are ignored', () => {
    const html = render(true);
    expect(html).toMatch(/perspective\(1400px\) rotateY\(-90deg\)/); // the turn
    expect(html).toMatch(/scale\(1\.06\)/); // the orange form dissolving
    expect(html).toMatch(/pointer-events:none/);
  });

  it('TEST-AUTH-LOGIN-ANIM-003 the exit animations are switched off for reduced motion', () => {
    expect(unguardedAnimations(render(true))).toEqual([]);
    expect(unguardedAnimations(render(false))).toEqual([]);
  });

  it('TEST-AUTH-LOGIN-ANIM-004 the redirect waits for the longest exit animation, and not much longer', () => {
    // hold 100 ms + turn 580 ms = 680; the orange form dissolves 140 ms + 560 ms = 700. Navigating before 700 would cut it off.
    expect(EXIT_MS).toBeGreaterThanOrEqual(700);
    expect(EXIT_MS).toBeLessThanOrEqual(800);
  });

  it('TEST-AUTH-LOGIN-ANIM-005 when not leaving, the screen shows its entrance and takes clicks', () => {
    const html = render(false);
    expect(html).not.toMatch(/pointer-events:none/);
    expect(html).not.toMatch(/rotateY\(-90deg\)/);
  });

  it('TEST-AUTH-LOGIN-ANIM-006 the sky, vignette and grain are one shared picture, so the hand-over curtain matches the screen', () => {
    // The curtain renders these same two components. If the backdrop drew its own copy they could drift apart and the hand-over
    // would show a visible change.
    const svgOf = (markup: string) => markup.match(/<svg[\s\S]*?<\/svg>/)?.[0] ?? '';
    const html = render(true);
    expect(svgOf(renderToString(<SkyLayer />))).not.toBe('');
    expect(html).toContain(svgOf(renderToString(<SkyLayer />)));
    expect(html).toContain(svgOf(renderToString(<FinishLayer />)));
  });
});
