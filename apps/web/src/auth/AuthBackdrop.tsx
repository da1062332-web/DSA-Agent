// apps/web/src/auth/AuthBackdrop.tsx — full-screen backdrop for the sign-in, password and invitation screens (owner: Dev 1).
// A navy field with one soft tangerine form at its centre, the brand mark on the left and the white panel on the right. On a narrow
// screen the brand sits above the panel. The art is drawn in SVG (no image download).
// Motion is a short staggered entrance, a very slow drift of the orange form, a progress bar while signing in, one small shake
// when it fails, and on success the panel makes one turn to a plain white back (`leaving`), which HandoverCurtain then grows to fill
// the screen and dissolve into the dashboard. Every animation is switched off for people who asked their system for reduced motion.
import { Box, Fade, LinearProgress, Stack, Typography } from '@mui/material';
import { keyframes } from '@mui/material/styles';
import { createContext, useContext, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

const rise = keyframes`from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; }`;
const panelIn = keyframes`from { opacity: 0; transform: translateY(22px) scale(0.985); } to { opacity: 1; transform: none; }`;
const slideIn = keyframes`from { opacity: 0; transform: translateX(-18px); } to { opacity: 1; transform: none; }`;
const fadeIn = keyframes`from { opacity: 0; } to { opacity: 1; }`;
const orbIn = keyframes`from { opacity: 0; transform: scale(0.94); } to { opacity: 1; transform: none; }`;
const drift = keyframes`from { transform: translate3d(0, 0, 0) scale(1); } to { transform: translate3d(-14px, -10px, 0) scale(1.025); }`;

// One turn that keeps the card solid white throughout: to edge-on, then on from the opposite edge back to flat. At the edge-on moment
// (45 %) the card is a sliver, so its content is swapped away there unseen and it comes round as a blank white back.
const flip = keyframes`
  0% { transform: perspective(1600px) rotateY(0deg) scale(1); animation-timing-function: cubic-bezier(0.4, 0, 1, 1); }
  45% { transform: perspective(1600px) rotateY(90deg) scale(1.04); }
  45.01% { transform: perspective(1600px) rotateY(-90deg) scale(1.04); animation-timing-function: cubic-bezier(0, 0, 0.4, 1); }
  100% { transform: perspective(1600px) rotateY(0deg) scale(1); }
`;
const contentAway = keyframes`0%, 45% { opacity: 1; } 45.01%, 100% { opacity: 0; }`;
const slideOut = keyframes`from { opacity: 1; transform: none; } to { opacity: 0; transform: translateX(-26px); }`;
const fadeOut = keyframes`from { opacity: 1; } to { opacity: 0; }`;

/** False when the person asked their system for reduced motion: then nothing animates and the redirect is immediate. */
export function motionAllowed(): boolean {
  return !(typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

// The exit, in milliseconds: a short hold so the "Signed in" tick is seen, then the turn. At EXIT_MS the card is flat again and blank
// white, which is where HandoverCurtain takes over from it.
const HOLD_MS = 120;
const FLIP_MS = 600;
const SMOOTH = 'cubic-bezier(0.4, 0, 0.2, 1)';
export const EXIT_MS = HOLD_MS + FLIP_MS;

// True while the screen plays its exit. Set by <AuthBackdrop leaving>, read by the brand and the panel.
const LeavingContext = createContext(false);

// One animation, dropped entirely under reduced motion (the element then simply shows in its final state).
const motion = (animation: string) => ({
  animation,
  '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
});

// Fades a block of content up into place. `delay` in milliseconds staggers blocks one after another.
export function Reveal({ delay = 0, children }: { delay?: number; children: ReactNode }) {
  return <Box sx={motion(`${rise} 560ms ${EASE} ${delay}ms both`)}>{children}</Box>;
}

// Deterministic pseudo-random numbers (mulberry32), so every render draws the same art and server and client output match.
function seeded(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Blob = { cx: number; cy: number; r: number; fill: string; opacity: number };

// The soft form: many overlapping discs inside one circle, warm in the middle, lit from the upper left, shaded to the lower right.
const CENTRE = { x: 850, y: 690, r: 320 };
const BODY = ['#F89344', '#F47E3C', '#EC6E36', '#E35F33', '#F9A15C', '#D9542F'];
const BLOBS: Blob[] = (() => {
  const rand = seeded(20261205);
  const out: Blob[] = [];
  const disc = (
    count: number,
    spread: number,
    dx: number,
    dy: number,
    rMin: number,
    rMax: number,
    colours: string[],
    oMin: number,
    oMax: number,
  ) => {
    for (let i = 0; i < count; i += 1) {
      const angle = rand() * Math.PI * 2;
      const dist = Math.sqrt(rand()) * CENTRE.r * spread;
      out.push({
        cx: CENTRE.x + dx + Math.cos(angle) * dist,
        cy: CENTRE.y + dy + Math.sin(angle) * dist,
        r: rMin + rand() * (rMax - rMin),
        fill: colours[Math.floor(rand() * colours.length)] ?? '#F89344',
        opacity: oMin + rand() * (oMax - oMin),
      });
    }
  };
  disc(300, 1, 0, 0, 16, 50, BODY, 0.4, 0.8);
  disc(70, 0.6, 120, 130, 18, 48, ['#B8432A', '#A63A28', '#8F3324'], 0.3, 0.55); // shade, lower right
  disc(60, 0.5, -120, -150, 12, 36, ['#FFC08A', '#FFD3A8', '#FFB070'], 0.3, 0.6); // light, upper left
  return out;
})();

// One full-screen SVG layer. All layers share a viewBox and `slice`, so they line up on every screen shape.
function Layer({ children }: { children: ReactNode }) {
  return (
    <Box
      component="svg"
      aria-hidden
      viewBox="0 0 1600 1000"
      preserveAspectRatio="xMidYMid slice"
      sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }}
    >
      {children}
    </Box>
  );
}

// The sky: the plain navy gradient.
function SkyLayer() {
  return (
    <Layer>
      <defs>
        <linearGradient id="dsa-auth-sky" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#1C3F60" />
          <stop offset="0.55" stopColor="#163552" />
          <stop offset="1" stopColor="#0D2136" />
        </linearGradient>
      </defs>
      <rect width="1600" height="1000" fill="url(#dsa-auth-sky)" />
    </Layer>
  );
}

// The vignette and film grain over everything.
function FinishLayer() {
  return (
    <Layer>
      <defs>
        <radialGradient id="dsa-auth-vignette" cx="0.5" cy="0.5" r="0.75">
          <stop offset="0.55" stopColor="#06111D" stopOpacity="0" />
          <stop offset="1" stopColor="#06111D" stopOpacity="0.6" />
        </radialGradient>
        {/* Film grain over the whole picture. */}
        <filter id="dsa-auth-grain">
          <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" stitchTiles="stitch" />
          <feColorMatrix type="saturate" values="0" />
        </filter>
      </defs>
      <rect width="1600" height="1000" fill="url(#dsa-auth-vignette)" />
      <rect
        width="1600"
        height="1000"
        filter="url(#dsa-auth-grain)"
        opacity="0.07"
        style={{ mixBlendMode: 'overlay' }}
      />
    </Layer>
  );
}

// Three layers: the sky, then the orange form with its glow (the only layer that moves), then the vignette and film grain over both.
// The form is moved as a whole by its wrapper, so the browser draws its blur once and the drift costs almost nothing.
function BackdropArt() {
  return (
    <>
      <SkyLayer />

      <Box
        sx={{
          position: 'absolute',
          inset: 0,
          ...motion(`${orbIn} 1600ms cubic-bezier(0.16, 1, 0.3, 1) both`),
        }}
      >
        <Box
          sx={{
            position: 'absolute',
            inset: 0,
            willChange: 'transform',
            ...motion(`${drift} 28s ease-in-out infinite alternate`),
          }}
        >
          <Layer>
            <defs>
              <radialGradient id="dsa-auth-glow" cx="850" cy="680" r="620" gradientUnits="userSpaceOnUse">
                <stop offset="0" stopColor="#F89344" stopOpacity="0.38" />
                <stop offset="0.45" stopColor="#F89344" stopOpacity="0.1" />
                <stop offset="1" stopColor="#F89344" stopOpacity="0" />
              </radialGradient>
              {/* Curly, slightly out-of-focus edge: turbulence displaces the discs, then a light blur softens them. */}
              <filter id="dsa-auth-fluff" x="-20%" y="-20%" width="140%" height="140%">
                <feTurbulence
                  type="fractalNoise"
                  baseFrequency="0.018"
                  numOctaves="3"
                  seed="4"
                  result="noise"
                />
                <feDisplacementMap
                  in="SourceGraphic"
                  in2="noise"
                  scale="46"
                  xChannelSelector="R"
                  yChannelSelector="G"
                  result="moved"
                />
                <feGaussianBlur in="moved" stdDeviation="5" />
              </filter>
              <radialGradient id="dsa-auth-body" cx="0.42" cy="0.38" r="0.62">
                <stop offset="0" stopColor="#FBA867" />
                <stop offset="0.6" stopColor="#EE7538" />
                <stop offset="1" stopColor="#C94C2C" />
              </radialGradient>
              <filter id="dsa-auth-soft" x="-30%" y="-30%" width="160%" height="160%">
                <feGaussianBlur stdDeviation="28" />
              </filter>
            </defs>
            <rect width="1600" height="1000" fill="url(#dsa-auth-glow)" />
            <circle
              cx={CENTRE.x}
              cy={CENTRE.y}
              r={CENTRE.r * 0.92}
              fill="url(#dsa-auth-body)"
              filter="url(#dsa-auth-soft)"
            />
            <g filter="url(#dsa-auth-fluff)">
              {BLOBS.map((b, i) => (
                <circle key={i} cx={b.cx} cy={b.cy} r={b.r} fill={b.fill} fillOpacity={b.opacity} />
              ))}
            </g>
          </Layer>
        </Box>
      </Box>

      <FinishLayer />
    </>
  );
}

function BrandMark() {
  const leaving = useContext(LeavingContext);
  return (
    <Box
      sx={{
        textAlign: { xs: 'center', md: 'left' },
        textShadow: '0 1px 12px rgba(6, 17, 29, 0.45)',
        ...motion(leaving ? `${slideOut} 380ms ${SMOOTH} 60ms both` : `${slideIn} 760ms ${EASE} 120ms both`),
      }}
    >
      <Stack
        direction="row"
        alignItems="center"
        spacing={1.5}
        sx={{ justifyContent: { xs: 'center', md: 'flex-start' } }}
      >
        <Box
          sx={{
            width: { xs: 40, md: 46 },
            height: { xs: 40, md: 46 },
            flexShrink: 0,
            borderRadius: '10px',
            bgcolor: '#FFFFFF',
            display: 'grid',
            placeItems: 'center',
            boxShadow: '0 6px 18px rgba(6, 17, 29, 0.35)',
          }}
        >
          <Box component="img" src="/logo.png" alt="" sx={{ width: '70%', height: '70%' }} />
        </Box>
        <Typography
          component="p"
          sx={{
            color: '#FFFFFF',
            fontWeight: 600,
            fontSize: { xs: '1.5rem', md: '1.875rem' },
            letterSpacing: '-0.02em',
            lineHeight: 1.1,
          }}
        >
          DSA CRM
        </Typography>
      </Stack>
      <Typography
        sx={{ mt: 1.25, color: 'rgba(255, 255, 255, 0.78)', fontSize: { xs: '0.8125rem', md: '0.9375rem' } }}
      >
        Loan Origination &amp; Distribution Platform
      </Typography>
    </Box>
  );
}

// The white panel on the right. `tall` stretches it down the screen like a sheet, with `footer` pinned to its bottom. `busy` shows a
// thin progress bar along its top edge. Raising `shake` (any new number) shakes the panel once, for a failed attempt.
export function AuthPanel({
  children,
  footer,
  tall,
  busy,
  shake,
}: {
  children: ReactNode;
  footer?: ReactNode;
  tall?: boolean;
  busy?: boolean;
  shake?: number;
}) {
  const leaving = useContext(LeavingContext);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = panel.current;
    if (!shake || !el || typeof el.animate !== 'function') return;
    if (!motionAllowed()) return;
    el.animate(
      ['0px', '-8px', '7px', '-5px', '3px', '0px'].map((x) => ({ transform: `translateX(${x})` })),
      { duration: 420, easing: 'ease-out' },
    );
  }, [shake]);

  // On the way out the content goes at the edge-on moment; the white card itself never fades.
  const away = leaving ? motion(`${contentAway} ${FLIP_MS}ms linear ${HOLD_MS}ms both`) : {};

  return (
    <Box
      ref={panel}
      data-auth-panel
      sx={{
        position: 'relative',
        overflow: 'hidden',
        bgcolor: '#FFFFFF',
        color: 'text.primary',
        borderRadius: '6px',
        boxShadow: '0 24px 64px rgba(4, 12, 24, 0.38), 0 2px 6px rgba(4, 12, 24, 0.18)',
        px: { xs: 3, sm: 5 },
        pt: { xs: 3.5, sm: 5 },
        pb: { xs: 3, sm: 4 },
        display: 'flex',
        flexDirection: 'column',
        minHeight: tall ? { md: 'min(620px, calc(100vh - 96px))' } : undefined,
        ...(leaving
          ? { willChange: 'transform', ...motion(`${flip} ${FLIP_MS}ms linear ${HOLD_MS}ms both`) }
          : motion(`${panelIn} 640ms ${EASE} 180ms both`)),
      }}
    >
      <Fade in={!!busy} timeout={200} unmountOnExit>
        <LinearProgress
          aria-hidden
          sx={{ position: 'absolute', top: 0, left: 0, right: 0, height: 3, bgcolor: 'transparent' }}
        />
      </Fade>
      <Box sx={away}>{children}</Box>
      {footer && <Box sx={{ mt: 'auto', pt: 4, ...away }}>{footer}</Box>}
    </Box>
  );
}

export function AuthBackdrop({ children, leaving = false }: { children: ReactNode; leaving?: boolean }) {
  return (
    <LeavingContext.Provider value={leaving}>
      <Box
        sx={{
          position: 'relative',
          minHeight: '100vh',
          overflow: 'hidden',
          bgcolor: '#163552',
          ...(leaving ? { pointerEvents: 'none' } : {}),
        }}
      >
        <BackdropArt />
        <Box
          sx={{
            position: 'relative',
            zIndex: 1,
            minHeight: '100vh',
            display: 'flex',
            flexDirection: { xs: 'column', md: 'row' },
            alignItems: { xs: 'stretch', md: 'center' },
            justifyContent: { xs: 'flex-start', md: 'space-between' },
            gap: { xs: 3.5, md: 6 },
            px: { xs: 2, sm: 4, md: '7vw', lg: '11vw' },
            py: { xs: 5, md: 6 },
          }}
        >
          <BrandMark />
          <Box sx={{ width: '100%', maxWidth: 440, mx: { xs: 'auto', md: 0 }, flexShrink: 0 }}>
            {children}
          </Box>
        </Box>
        <Stack
          direction="row"
          alignItems="center"
          spacing={1}
          sx={{
            display: { xs: 'none', md: 'flex' },
            position: 'absolute',
            left: 24,
            bottom: 18,
            zIndex: 1,
            ...motion(leaving ? `${fadeOut} 300ms ease both` : `${fadeIn} 900ms ease 900ms both`),
          }}
        >
          <Box
            sx={{
              width: 16,
              height: 16,
              borderRadius: '4px',
              bgcolor: 'rgba(255, 255, 255, 0.9)',
              display: 'grid',
              placeItems: 'center',
            }}
          >
            <Box component="img" src="/logo.png" alt="" sx={{ width: 12, height: 12 }} />
          </Box>
          <Typography sx={{ color: 'rgba(255, 255, 255, 0.72)', fontSize: '0.75rem' }}>
            Empower · Manage · Grow
          </Typography>
        </Stack>
      </Box>
    </LeavingContext.Provider>
  );
}
