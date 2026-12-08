// apps/web/src/auth/HandoverCurtain.tsx — carries the white sign-in card over into the dashboard (owner: Dev 1).
//
// The sign-in card ends its turn as a blank white back. The sign-in screen then calls coverScreen() with the card's position: a white
// sheet appears exactly on the card, outside the router so it survives the page change, and grows until it fills the screen. Only then
// does the page change. The dashboard loads its profile behind the white sheet, so no half-drawn page is seen, and when it has drawn it
// calls revealScreen() (see <HandoverDone />) and the white dissolves into it.
//
// Nothing else depends on it: if no one ever calls revealScreen(), it lifts by itself after FAILSAFE_MS, so a failed load never leaves
// a person stuck behind it.
import { Box } from '@mui/material';
import { keyframes } from '@mui/material/styles';
import { useEffect, useSyncExternalStore } from 'react';
import { motionAllowed } from './AuthBackdrop';

type Phase = 'off' | 'covering' | 'revealing';
type Box4 = { top: number; left: number; width: number; height: number };

/** How long the white card takes to fill the screen, in milliseconds. The page changes once it has. */
export const GROW_MS = 480;
/** How long the dissolve into the dashboard takes, in milliseconds. */
export const REVEAL_MS = 500;
/** The longest the curtain stays up with no answer from the dashboard, in milliseconds. */
export const FAILSAFE_MS = 3500;

let phase: Phase = 'off';
let startClip: string | null = null;
let failsafe: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function setPhase(next: Phase) {
  phase = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const handoverPhase = (): Phase => phase;

/** The clip that cuts a full-screen sheet down to exactly the card, rounded corners included. */
export function clipToCard(card: Box4, screen: { width: number; height: number }): string {
  const px = (n: number) => `${Math.max(0, Math.round(n))}px`;
  const right = screen.width - card.left - card.width;
  const bottom = screen.height - card.top - card.height;
  return `inset(${px(card.top)} ${px(right)} ${px(bottom)} ${px(card.left)} round 6px)`;
}

/** Puts the white sheet up, starting on `card` when given (otherwise full screen at once). */
export function coverScreen(card?: Box4) {
  clearTimeout(failsafe);
  startClip =
    card && typeof window !== 'undefined'
      ? clipToCard(card, { width: window.innerWidth, height: window.innerHeight })
      : null;
  setPhase('covering');
  failsafe = setTimeout(revealScreen, FAILSAFE_MS);
}

/** Starts the dissolve. Does nothing unless the sheet is up. */
export function revealScreen() {
  if (phase !== 'covering') return;
  clearTimeout(failsafe);
  if (!motionAllowed()) {
    setPhase('off');
    return;
  }
  setPhase('revealing');
}

/** Removes the sheet once the dissolve has finished. */
export function clearScreen() {
  clearTimeout(failsafe);
  setPhase('off');
}

/** Render inside the dashboard shell: when it mounts, the dashboard has drawn, so the sheet lifts. */
export function HandoverDone() {
  useEffect(() => {
    revealScreen();
  }, []);
  return null;
}

const dissolve = keyframes`from { opacity: 1; } to { opacity: 0; }`;
const grow = (from: string) =>
  keyframes`from { clip-path: ${from}; } to { clip-path: inset(0px 0px 0px 0px round 0px); }`;

// Mounted once at the app root, outside the router.
export function HandoverCurtain() {
  const current = useSyncExternalStore(subscribe, handoverPhase, () => 'off' as Phase);
  if (current === 'off') return null;
  const animation =
    current === 'revealing'
      ? `${dissolve} ${REVEAL_MS}ms cubic-bezier(0.4, 0, 0.2, 1) both`
      : startClip
        ? `${grow(startClip)} ${GROW_MS}ms cubic-bezier(0.65, 0, 0.35, 1) both`
        : undefined;
  return (
    <Box
      aria-hidden
      data-testid="auth.handover"
      onAnimationEnd={current === 'revealing' ? clearScreen : undefined}
      sx={{
        position: 'fixed',
        inset: 0,
        // Above the top bar, drawers, dialogs and toasts, which stack up to 1500.
        zIndex: 3000,
        bgcolor: '#FFFFFF',
        // Blocks clicks on the half-loaded dashboard while it covers, lets them through once it dissolves.
        pointerEvents: current === 'covering' ? 'auto' : 'none',
        animation,
      }}
    />
  );
}
