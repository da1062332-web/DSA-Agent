// apps/web/src/auth/HandoverCurtain.tsx — keeps the sign-in background on screen while the app changes from the sign-in page to the
// dashboard (owner: Dev 1).
//
// The sign-in screen ends its exit as the plain navy background. Navigating away unmounts it, and the dashboard then loads its profile
// before it can draw: without this the person would see a blank white page for that moment. So just before it navigates, the sign-in
// screen calls coverScreen(). That puts an identical navy screen over the whole app, outside the router so it survives the page change.
// When the dashboard has drawn it calls revealScreen() (see <HandoverDone />) and the curtain dissolves, while the dashboard fades in.
//
// Nothing else depends on it: if no one ever calls revealScreen(), it lifts by itself after FAILSAFE_MS, so a failed load never leaves
// a person stuck behind it.
import { Box } from '@mui/material';
import { keyframes } from '@mui/material/styles';
import { useEffect, useSyncExternalStore } from 'react';
import { FinishLayer, SkyLayer, motionAllowed } from './AuthBackdrop';

type Phase = 'off' | 'covering' | 'revealing';

/** The longest the curtain stays up with no answer from the dashboard, in milliseconds. */
export const FAILSAFE_MS = 3500;
/** How long the dissolve takes, in milliseconds. */
export const REVEAL_MS = 560;

let phase: Phase = 'off';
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

/** Puts the curtain over the app. Called by the sign-in screen in the same moment it navigates. */
export function coverScreen() {
  clearTimeout(failsafe);
  setPhase('covering');
  failsafe = setTimeout(revealScreen, FAILSAFE_MS);
}

/** Starts the dissolve. Does nothing unless the curtain is up. */
export function revealScreen() {
  if (phase !== 'covering') return;
  clearTimeout(failsafe);
  if (!motionAllowed()) {
    setPhase('off');
    return;
  }
  setPhase('revealing');
}

/** Removes the curtain once the dissolve has finished. */
export function clearScreen() {
  clearTimeout(failsafe);
  setPhase('off');
}

/** Render inside the dashboard shell: when it mounts, the dashboard has drawn, so the curtain lifts. */
export function HandoverDone() {
  useEffect(() => {
    revealScreen();
  }, []);
  return null;
}

const dissolve = keyframes`from { opacity: 1; } to { opacity: 0; }`;

// Mounted once at the app root, outside the router.
export function HandoverCurtain() {
  const current = useSyncExternalStore(subscribe, handoverPhase, () => 'off' as Phase);
  if (current === 'off') return null;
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
        bgcolor: '#163552',
        // Blocks clicks on the half-loaded dashboard while it covers, lets them through once it dissolves.
        pointerEvents: current === 'covering' ? 'auto' : 'none',
        ...(current === 'revealing'
          ? { animation: `${dissolve} ${REVEAL_MS}ms cubic-bezier(0.4, 0, 0.2, 1) both` }
          : {}),
      }}
    >
      <SkyLayer />
      <FinishLayer />
    </Box>
  );
}
