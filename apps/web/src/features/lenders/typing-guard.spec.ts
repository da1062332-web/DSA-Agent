// Typing guard (owner: Dipanshu). Pure part: what a number or code box keeps, and the warning when it drops something.
import { describe, expect, it } from 'vitest';
import { sanitizeTyped } from './typing-guard';

describe('typing guard', () => {
  it('TEST-GUARD-001 a percentage box drops alphabets and says so', () => {
    const r = sanitizeTyped('percent', '10a.5');
    expect(r.value).toBe('10.5');
    expect(r.warning).toMatch(/Alphabets are not allowed/);
  });

  it('TEST-GUARD-002 clean text passes with no warning', () => {
    expect(sanitizeTyped('percent', '10.5')).toEqual({ value: '10.5', warning: null });
    expect(sanitizeTyped('integer', '742')).toEqual({ value: '742', warning: null });
    expect(sanitizeTyped('rupees', '3,00,000.50')).toEqual({ value: '3,00,000.50', warning: null });
    expect(sanitizeTyped('percent', '')).toEqual({ value: '', warning: null });
  });

  it('TEST-GUARD-003 a second decimal point and a third decimal place are dropped', () => {
    expect(sanitizeTyped('percent', '10.5.')).toEqual({
      value: '10.5',
      warning: 'Only one decimal point is allowed.',
    });
    expect(sanitizeTyped('percent', '10.555')).toEqual({
      value: '10.55',
      warning: 'At most two decimal places.',
    });
    expect(sanitizeTyped('rupees', '25000.505').value).toBe('25000.50');
  });

  it('TEST-GUARD-004 symbols are dropped with their own wording, and a whole number box takes no decimal point', () => {
    const r = sanitizeTyped('integer', '12-3');
    expect(r.value).toBe('123');
    expect(r.warning).toMatch(/That character is not allowed/);
    expect(sanitizeTyped('integer', '12.5').value).toBe('125');
  });

  it('TEST-GUARD-005 a percentage above 100 is kept but warned about; a custom maximum works for whole numbers', () => {
    expect(sanitizeTyped('percent', '120')).toEqual({
      value: '120',
      warning: 'This cannot be more than 100.',
    });
    expect(sanitizeTyped('integer', '1000', { max: 720 }).warning).toBe('This cannot be more than 720.');
    expect(sanitizeTyped('integer', '720', { max: 720 }).warning).toBeNull();
  });

  it('TEST-GUARD-006 a pincode list takes digits, commas and spaces only', () => {
    const r = sanitizeTyped('pincodeList', '411, 56x034');
    expect(r.value).toBe('411, 56034');
    expect(r.warning).toMatch(/Alphabets are not allowed/);
  });

  it('TEST-GUARD-007 a code list takes letters, underscores, commas and spaces, and refuses digits', () => {
    expect(sanitizeTyped('codeList', 'PVT_LTD, PROPRIETORSHIP')).toEqual({
      value: 'PVT_LTD, PROPRIETORSHIP',
      warning: null,
    });
    const r = sanitizeTyped('codeList', 'PVT9_LTD');
    expect(r.value).toBe('PVT_LTD');
    expect(r.warning).toMatch(/Numbers are not allowed/);
  });

  it('TEST-GUARD-008 a digits box stops at its length, and a phone box keeps a plus sign, spaces and hyphens', () => {
    const r = sanitizeTyped('digits', '4110011', { maxLength: 6 });
    expect(r.value).toBe('411001');
    expect(r.warning).toBe('At most 6 characters.');
    expect(sanitizeTyped('phone', '+91 98765-43210')).toEqual({ value: '+91 98765-43210', warning: null });
    expect(sanitizeTyped('phone', '98765abc').value).toBe('98765');
  });

  it('TEST-GUARD-009 pasting a whole sentence leaves only what the box can hold', () => {
    const r = sanitizeTyped('percent', 'about 10.5%');
    expect(r.value).toBe('10.5');
    expect(r.warning).toMatch(/Alphabets are not allowed/);
  });
});
