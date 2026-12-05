// apps/web/src/auth/AuthBackdrop.tsx — full-screen backdrop for the sign-in, password and invitation screens (owner: Dev 1).
// A navy field with one soft tangerine form at its centre, the brand mark on the left and the white panel on the right. On a narrow
// screen the brand sits above the panel. The art is one static SVG: no image download, no animation.
import { Box, Stack, Typography } from '@mui/material';
import type { ReactNode } from 'react';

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

function BackdropArt() {
  return (
    <Box
      component="svg"
      aria-hidden
      viewBox="0 0 1600 1000"
      preserveAspectRatio="xMidYMid slice"
      sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }}
    >
      <defs>
        <linearGradient id="dsa-auth-sky" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#1C3F60" />
          <stop offset="0.55" stopColor="#163552" />
          <stop offset="1" stopColor="#0D2136" />
        </linearGradient>
        <radialGradient id="dsa-auth-glow" cx="850" cy="680" r="620" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#F89344" stopOpacity="0.38" />
          <stop offset="0.45" stopColor="#F89344" stopOpacity="0.1" />
          <stop offset="1" stopColor="#F89344" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="dsa-auth-vignette" cx="0.5" cy="0.5" r="0.75">
          <stop offset="0.55" stopColor="#06111D" stopOpacity="0" />
          <stop offset="1" stopColor="#06111D" stopOpacity="0.6" />
        </radialGradient>
        {/* Curly, slightly out-of-focus edge: turbulence displaces the discs, then a light blur softens them. */}
        <filter id="dsa-auth-fluff" x="-20%" y="-20%" width="140%" height="140%">
          <feTurbulence type="fractalNoise" baseFrequency="0.018" numOctaves="3" seed="4" result="noise" />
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
        {/* Film grain over the whole picture. */}
        <filter id="dsa-auth-grain">
          <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" stitchTiles="stitch" />
          <feColorMatrix type="saturate" values="0" />
        </filter>
      </defs>

      <rect width="1600" height="1000" fill="url(#dsa-auth-sky)" />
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
      <rect width="1600" height="1000" fill="url(#dsa-auth-vignette)" />
      <rect
        width="1600"
        height="1000"
        filter="url(#dsa-auth-grain)"
        opacity="0.07"
        style={{ mixBlendMode: 'overlay' }}
      />
    </Box>
  );
}

function BrandMark() {
  return (
    <Box sx={{ textAlign: { xs: 'center', md: 'left' }, textShadow: '0 1px 12px rgba(6, 17, 29, 0.45)' }}>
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

// The white panel on the right. `tall` stretches it down the screen like a sheet, with `footer` pinned to its bottom.
export function AuthPanel({
  children,
  footer,
  tall,
}: {
  children: ReactNode;
  footer?: ReactNode;
  tall?: boolean;
}) {
  return (
    <Box
      sx={{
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
      }}
    >
      <Box>{children}</Box>
      {footer && <Box sx={{ mt: 'auto', pt: 4 }}>{footer}</Box>}
    </Box>
  );
}

export function AuthBackdrop({ children }: { children: ReactNode }) {
  return (
    <Box sx={{ position: 'relative', minHeight: '100vh', overflow: 'hidden', bgcolor: '#163552' }}>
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
        <Box sx={{ width: '100%', maxWidth: 440, mx: { xs: 'auto', md: 0 }, flexShrink: 0 }}>{children}</Box>
      </Box>
      <Stack
        direction="row"
        alignItems="center"
        spacing={1}
        sx={{ display: { xs: 'none', md: 'flex' }, position: 'absolute', left: 24, bottom: 18, zIndex: 1 }}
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
  );
}
