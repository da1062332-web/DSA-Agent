import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { AuthBackdrop, AuthPanel, EXIT_MS } from './AuthBackdrop';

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
  it('TEST-AUTH-LOGIN-ANIM-002 while leaving, the panel flips out, the screen fades and clicks are ignored', () => {
    const html = render(true);
    expect(html).toMatch(/perspective\(1400px\) rotateY/); // the flip keyframes are in the page
    expect(html).toMatch(/pointer-events:none/);
    expect(html).toMatch(/240ms ease-in 390ms both/); // the fade-out of the whole screen
  });

  it('TEST-AUTH-LOGIN-ANIM-003 the exit animations are switched off for reduced motion', () => {
    expect(unguardedAnimations(render(true))).toEqual([]);
    expect(unguardedAnimations(render(false))).toEqual([]);
  });

  it('TEST-AUTH-LOGIN-ANIM-004 the redirect waits for the longest exit animation, and not much longer', () => {
    // flip 460 ms; the fade starts at 390 ms and lasts 240 ms, so everything is done at 630 ms
    expect(EXIT_MS).toBeGreaterThanOrEqual(630);
    expect(EXIT_MS).toBeLessThanOrEqual(700);
  });

  it('TEST-AUTH-LOGIN-ANIM-005 when not leaving, the screen keeps its entrance and ignores nothing', () => {
    const html = render(false);
    expect(html).not.toMatch(/pointer-events:none/);
    expect(html).not.toMatch(/rotateY\(-88deg\)/);
  });
});
