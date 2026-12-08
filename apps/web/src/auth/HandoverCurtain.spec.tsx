import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import {
  FAILSAFE_MS,
  HandoverCurtain,
  clearScreen,
  clipToCard,
  coverScreen,
  handoverPhase,
  revealScreen,
} from './HandoverCurtain';

beforeEach(() => {
  vi.useFakeTimers();
  clearScreen();
});
afterEach(() => {
  clearScreen();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('sign-in to dashboard hand-over curtain', () => {
  it('TEST-AUTH-HANDOVER-001 it is not shown until the sign-in screen covers the app, and revealing with nothing up does nothing', () => {
    expect(handoverPhase()).toBe('off');
    revealScreen();
    expect(handoverPhase()).toBe('off');
    expect(renderToString(<HandoverCurtain />)).toBe('');
  });

  it('TEST-AUTH-HANDOVER-002 it covers, then dissolves when the dashboard has drawn, then goes away', () => {
    coverScreen();
    expect(handoverPhase()).toBe('covering');
    revealScreen();
    expect(handoverPhase()).toBe('revealing');
    clearScreen();
    expect(handoverPhase()).toBe('off');
  });

  it('TEST-AUTH-HANDOVER-003 if the dashboard never answers, the curtain lifts by itself', () => {
    coverScreen();
    vi.advanceTimersByTime(FAILSAFE_MS - 1);
    expect(handoverPhase()).toBe('covering');
    vi.advanceTimersByTime(1);
    expect(handoverPhase()).toBe('revealing');
  });

  it('TEST-AUTH-HANDOVER-004 the fail-safe does not fire again once the curtain has been revealed and cleared', () => {
    coverScreen();
    revealScreen();
    clearScreen();
    vi.advanceTimersByTime(FAILSAFE_MS * 2);
    expect(handoverPhase()).toBe('off');
  });

  it('TEST-AUTH-HANDOVER-005 with reduced motion the curtain goes away at once instead of dissolving', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
    coverScreen();
    revealScreen();
    expect(handoverPhase()).toBe('off');
  });

  it('TEST-AUTH-HANDOVER-006 covering twice keeps one curtain and restarts the fail-safe', () => {
    coverScreen();
    vi.advanceTimersByTime(FAILSAFE_MS - 100);
    coverScreen();
    vi.advanceTimersByTime(FAILSAFE_MS - 100);
    expect(handoverPhase()).toBe('covering');
    vi.advanceTimersByTime(100);
    expect(handoverPhase()).toBe('revealing');
  });

  it('TEST-AUTH-HANDOVER-007 the white sheet starts exactly on the card', () => {
    const card = { top: 140, left: 842, width: 440, height: 620 };
    expect(clipToCard(card, { width: 1440, height: 900 })).toBe('inset(140px 158px 140px 842px round 6px)');
  });

  it('TEST-AUTH-HANDOVER-008 a card taller than a small screen never gives a negative inset', () => {
    const card = { top: -40, left: 16, width: 358, height: 900 };
    expect(clipToCard(card, { width: 390, height: 700 })).toBe('inset(0px 16px 0px 16px round 6px)');
  });
});
