// Typing guard for number and code boxes (owner: Dipanshu; used by the P1-04, P2-04, P3-02, P4-04 and P4-12 forms). While a person types,
// anything the box cannot hold is dropped and a short warning says why ("Alphabets are not allowed here"), so a letter never sits in
// a percentage or an amount. The warning goes at the next valid keystroke or when the box loses focus. The pure part is
// sanitizeTyped; useTypingGuard keeps one warning per box. The save-time checks in each form stay: this only helps while typing.
import { useCallback, useState } from 'react';

export type GuardKind = 'percent' | 'integer' | 'rupees' | 'digits' | 'phone' | 'pincodeList' | 'codeList';

export interface GuardOptions {
  /** A number above this is kept but warned about (the form's own check refuses it on save). */
  max?: number;
  /** The most characters the box takes; the rest is dropped with a warning. */
  maxLength?: number;
}

export interface Typed {
  value: string;
  warning: string | null;
}

const ALLOWED: Record<GuardKind, RegExp> = {
  percent: /[0-9.]/,
  integer: /[0-9]/,
  rupees: /[0-9.,\s₹]/,
  digits: /[0-9]/,
  phone: /[0-9+\s-]/,
  pincodeList: /[0-9,\s]/,
  codeList: /[A-Za-z_,\s]/,
};

const HINT: Record<GuardKind, string> = {
  percent: 'numbers only, for example 10.5',
  integer: 'whole numbers only',
  rupees: 'numbers only, the amount in rupees',
  digits: 'digits only',
  phone: 'digits only, for example 9876543210',
  pincodeList: 'digits only, separated by commas',
  codeList: 'letters and underscores only, such as PVT_LTD, separated by commas',
};

/** Drops a second decimal point and digits past the second decimal; reports which it did. */
function trimDecimals(value: string): { value: string; warning: string | null } {
  const first = value.indexOf('.');
  if (first === -1) return { value, warning: null };
  const head = value.slice(0, first + 1);
  const rest = value.slice(first + 1);
  const hadSecondDot = rest.includes('.');
  // Commas and spaces cannot sit inside the paise part of an amount.
  const digits = rest.replace(/[^0-9]/g, '');
  const kept = digits.slice(0, 2);
  if (hadSecondDot) return { value: head + kept, warning: 'Only one decimal point is allowed.' };
  if (digits.length > 2) return { value: head + kept, warning: 'At most two decimal places.' };
  return { value: head + digits, warning: null };
}

/** The box's text with what it cannot hold removed, and a warning when anything was removed or the number is too big. */
export function sanitizeTyped(kind: GuardKind, raw: string, options: GuardOptions = {}): Typed {
  const allowed = ALLOWED[kind];
  let value = '';
  let removedLetter = false;
  let removedDigit = false;
  let removedOther = false;
  for (const ch of raw) {
    if (allowed.test(ch)) value += ch;
    else if (/[A-Za-z]/.test(ch)) removedLetter = true;
    else if (/[0-9]/.test(ch)) removedDigit = true;
    else removedOther = true;
  }

  let warning: string | null = null;
  if (removedLetter && kind !== 'codeList') warning = `Alphabets are not allowed here. Type ${HINT[kind]}.`;
  else if (removedDigit) warning = `Numbers are not allowed here. Type ${HINT[kind]}.`;
  else if (removedOther || removedLetter) warning = `That character is not allowed here. Type ${HINT[kind]}.`;

  if (kind === 'percent' || kind === 'rupees') {
    const t = trimDecimals(value);
    value = t.value;
    warning ??= t.warning;
  }

  if (options.maxLength !== undefined && value.length > options.maxLength) {
    value = value.slice(0, options.maxLength);
    warning ??= `At most ${options.maxLength} characters.`;
  }

  const max = options.max ?? (kind === 'percent' ? 100 : undefined);
  if (max !== undefined && (kind === 'percent' || kind === 'integer' || kind === 'rupees')) {
    const n = Number(value.replace(/[,\s₹]/g, ''));
    if (value !== '' && Number.isFinite(n) && n > max)
      warning ??= `This cannot be more than ${max.toLocaleString('en-IN')}.`;
  }
  return { value, warning };
}

/** One warning per box. `guard` makes the onChange; `props` gives the TextField its warning text, colour and blur reset. */
export function useTypingGuard() {
  const [warnings, setWarnings] = useState<Record<string, string>>({});

  const note = useCallback((name: string, warning: string | null) => {
    setWarnings((w) => {
      if (warning) return w[name] === warning ? w : { ...w, [name]: warning };
      if (!(name in w)) return w;
      const next = { ...w };
      delete next[name];
      return next;
    });
  }, []);

  /** onChange for a TextField: sanitises, hands the clean text to `apply`, and records the warning. */
  const guard =
    (name: string, kind: GuardKind, apply: (clean: string) => void, options?: GuardOptions) =>
    (e: { target: { value: string } }) => {
      const typed = sanitizeTyped(kind, e.target.value, options);
      apply(typed.value);
      note(name, typed.warning);
    };

  /**
   * Spread onto the TextField. A save-time `error` shows in red and wins; otherwise a typing warning shows in amber; otherwise `help`.
   * The warning clears when the box loses focus.
   */
  const props = (name: string, help?: string, error?: string) => {
    const warning = error ? undefined : warnings[name];
    return {
      error: !!error,
      helperText: error ?? warning ?? help,
      color: warning ? ('warning' as const) : undefined,
      focused: warning ? true : undefined,
      FormHelperTextProps: warning ? { role: 'status', sx: { color: 'warning.main' } } : undefined,
      onBlur: () => note(name, null),
    };
  };

  return { guard, props, clear: (name: string) => note(name, null) };
}
