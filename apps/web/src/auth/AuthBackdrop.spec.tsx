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
  it('TEST-AUTH-LOGIN-ANIM-002 while leaving, the card makes its turn and clicks are ignored', () => {
    const html = render(true);
    expect(html).toContain('rotateY(90deg)'); // to edge-on
    expect(html).toContain('rotateY(-90deg)'); // and round from the other edge
    expect(html).toContain('pointer-events:none');
    expect(html).toContain('data-auth-panel'); // how the sign-in screen finds the card to hand over
  });

  it('TEST-AUTH-LOGIN-ANIM-003 the exit animations are switched off for reduced motion', () => {
    expect(unguardedAnimations(render(true))).toEqual([]);
    expect(unguardedAnimations(render(false))).toEqual([]);
  });

  it('TEST-AUTH-LOGIN-ANIM-004 the hand-over waits for the turn to finish, and not much longer', () => {
    // hold 120 ms + turn 600 ms. Handing over earlier would put the white sheet on a card that is still turned.
    expect(EXIT_MS).toBeGreaterThanOrEqual(720);
    expect(EXIT_MS).toBeLessThanOrEqual(800);
  });

  it('TEST-AUTH-LOGIN-ANIM-005 when not leaving, the screen shows its entrance and takes clicks', () => {
    const html = render(false);
    expect(html).not.toMatch(/pointer-events:none/);
    expect(html).not.toContain('rotateY(90deg)');
  });

  it('TEST-AUTH-LOGIN-ANIM-006 the card stays solid white while it turns: the turn never changes its opacity', () => {
    const keyframeBlocks = render(true).match(/@keyframes [\w-]+\{(?:[^{}]*\{[^{}]*\})*\}/g) ?? [];
    const turn = keyframeBlocks.filter((block) => block.includes('rotateY(90deg)'));
    expect(turn.length).toBeGreaterThan(0);
    for (const block of turn) expect(block).not.toContain('opacity');
  });
});
