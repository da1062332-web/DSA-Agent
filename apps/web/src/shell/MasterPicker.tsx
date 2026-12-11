// Business master picker (owner: Vaibhav; task P4-06, checklist 8.4.1). One component for every master list served by
// GET /v1/masters/{dataset}: pincode, IFSC, industry, constitution, end use, property type, document type and the rest.
// It searches by code or label prefix as the user types, keeps a retired or hidden value's label visible on an old record (looked up
// with GET /v1/masters/{dataset}/{code}), and hands the chosen value back with its attributes (district and state for a pincode,
// bank and branch for an IFSC) so a form can fill related fields.
import React, { useEffect, useMemo, useState } from 'react';
import { Autocomplete, Box, CircularProgress, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import type { MasterDataset, MasterListResponse, MasterValue } from '@dsa/contracts';
import { ApiError, apiFetch } from '../api/client';

export type { MasterValue };

export const searchMasters = (dataset: MasterDataset, q: string, limit = 20) =>
  apiFetch<MasterListResponse>(`/v1/masters/${dataset}`, { query: { q: q || undefined, limit } });

/** One value, also when hidden or retired; null when the code is unknown. */
export async function fetchMasterValue(dataset: MasterDataset, code: string): Promise<MasterValue | null> {
  try {
    return await apiFetch<MasterValue>(`/v1/masters/${dataset}/${encodeURIComponent(code)}`);
  } catch (err) {
    if (err instanceof ApiError && (err.httpStatus === 404 || err.httpStatus === 422)) return null;
    throw err;
  }
}

/** Waits until typing pauses, so a search is not sent for every key. */
function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export interface MasterPickerProps {
  dataset: MasterDataset;
  value: string | null | undefined;
  /** The chosen code and the full value (with attributes), or null when cleared. */
  onChange: (code: string | null, value: MasterValue | null) => void;
  label: string;
  required?: boolean;
  disabled?: boolean;
  error?: boolean;
  helperText?: string;
  size?: 'small' | 'medium';
  /** Characters to type before searching; large lists (pincodes, IFSC) default to 3. */
  minChars?: number;
  'data-testid'?: string;
}

const LARGE: MasterDataset[] = ['pincodes', 'ifsc'];

/** "411005 · Pune, Maharashtra" for code-like lists; the label alone otherwise. */
export const masterOptionText = (dataset: MasterDataset, v: MasterValue) =>
  LARGE.includes(dataset) ? `${v.code} · ${v.label}` : v.label;

export function MasterPicker({
  dataset,
  value,
  onChange,
  label,
  required,
  disabled,
  error,
  helperText,
  size = 'small',
  minChars,
  'data-testid': testId,
}: MasterPickerProps) {
  const min = minChars ?? (LARGE.includes(dataset) ? 3 : 0);
  const [input, setInput] = useState('');
  const term = useDebounced(input.trim(), 250);
  const searching = term.length >= min;

  const list = useQuery({
    queryKey: ['masters', dataset, term],
    queryFn: () => searchMasters(dataset, term),
    enabled: searching && !disabled,
    staleTime: 60_000,
  });
  const current = useQuery({
    queryKey: ['masters', dataset, 'one', value],
    queryFn: () => fetchMasterValue(dataset, value!),
    enabled: Boolean(value),
    staleTime: 300_000,
  });

  const selected = useMemo<MasterValue | null>(
    () =>
      value
        ? (current.data ?? { code: value, label: value, active: true, source: 'PLATFORM', attributes: {} })
        : null,
    [value, current.data],
  );
  const options = useMemo(() => {
    const found = list.data?.data ?? [];
    return selected && !found.some((o) => o.code === selected.code) ? [selected, ...found] : found;
  }, [list.data, selected]);

  const noText = !searching
    ? `Type at least ${min} characters`
    : list.isError
      ? 'Could not load the list'
      : 'No matching value';

  return (
    <Autocomplete<MasterValue, false, false, false>
      options={options}
      value={selected}
      disabled={disabled}
      size={size}
      filterOptions={(x) => x}
      loading={list.isFetching}
      isOptionEqualToValue={(a, b) => a.code === b.code}
      getOptionLabel={(o) => masterOptionText(dataset, o)}
      onInputChange={(_e, v, reason) => {
        if (reason === 'input') setInput(v);
        if (reason === 'clear') setInput('');
      }}
      onChange={(_e, v) => onChange(v ? v.code : null, v)}
      noOptionsText={noText}
      renderOption={(props, o) => (
        <Box component="li" {...props} key={o.code}>
          <Box>
            <Typography variant="body2">{masterOptionText(dataset, o)}</Typography>
            {!o.active && (
              <Typography variant="caption" color="text.secondary">
                No longer offered
              </Typography>
            )}
          </Box>
        </Box>
      )}
      renderInput={(params) => (
        <TextField
          {...params}
          label={label}
          required={required}
          error={error}
          helperText={
            helperText ??
            (selected && !selected.active ? 'This value is no longer offered for new records.' : undefined)
          }
          inputProps={{ ...params.inputProps, 'data-testid': testId ?? `masters.${dataset}` }}
          InputProps={{
            ...params.InputProps,
            endAdornment: (
              <>
                {list.isFetching ? <CircularProgress color="inherit" size={16} /> : null}
                {params.InputProps.endAdornment}
              </>
            ),
          }}
        />
      )}
    />
  );
}

/** District and state of a known pincode, from its master attributes; empty strings when unknown. */
export function pincodePlace(v: MasterValue | null | undefined): { district: string; state: string } {
  const a = (v?.attributes ?? {}) as Record<string, unknown>;
  return {
    district: typeof a.district === 'string' ? a.district : '',
    state: typeof a.state === 'string' ? a.state : '',
  };
}

export type PincodeStatus = 'empty' | 'incomplete' | 'checking' | 'known' | 'unknown' | 'unavailable';
export const UNKNOWN_PINCODE_MESSAGE = 'Not a valid Indian pincode';

/**
 * Whether a typed pincode is a real one (real-pincode check, contributed by Dipanshu): six digits are looked up on the India Post list.
 * unknown: the list does not have it (the form must not save; the API refuses it too). unavailable: the list could not be read, so
 * the form does not block and the API decides. checking: the lookup is on its way.
 */
export function usePincodeStatus(pincode: string): { status: PincodeStatus; value: MasterValue | null } {
  const code = pincode.trim();
  const complete = /^[1-9][0-9]{5}$/.test(code);
  const q = useQuery({
    queryKey: ['masters', 'pincodes', 'code', code],
    queryFn: () => fetchMasterValue('pincodes', code),
    enabled: complete,
    staleTime: 300_000,
    retry: false,
  });
  if (!code) return { status: 'empty', value: null };
  if (!complete) return { status: 'incomplete', value: null };
  if (q.isError) return { status: 'unavailable', value: null };
  if (q.isPending) return { status: 'checking', value: null };
  if (!q.data || !q.data.active) return { status: 'unknown', value: null };
  return { status: 'known', value: q.data };
}

/** The message a form shows and refuses to save on, or null: only a pincode the list does not have is a problem here. */
export const pincodeProblem = (status: PincodeStatus): string | null =>
  status === 'unknown' ? UNKNOWN_PINCODE_MESSAGE : null;

export interface PincodeFieldProps {
  value: string;
  /** The digits typed (at most six) and, once the pincode is on the master list, its value (district and state in attributes). */
  onChange: (pincode: string, known: MasterValue | null) => void;
  label?: string;
  error?: boolean;
  helperText?: string;
  size?: 'small' | 'medium';
  disabled?: boolean;
  'data-testid'?: string;
}

/**
 * A pincode text field that suggests matching pincodes from the master list as you type. Six digits that are not on the India Post
 * list show "Not a valid Indian pincode" (the form refuses to save them with usePincodeStatus); when the list cannot be read the field
 * does not block and the API decides. The form's own validation still applies and its error wins.
 */
export function PincodeField({
  value,
  onChange,
  label = 'Pincode',
  error,
  helperText,
  size = 'medium',
  disabled,
  'data-testid': testId,
}: PincodeFieldProps) {
  const term = useDebounced(value, 250);
  const list = useQuery({
    queryKey: ['masters', 'pincodes', term],
    queryFn: () => searchMasters('pincodes', term, 10),
    enabled: term.length >= 3 && !disabled,
    staleTime: 300_000,
  });
  const options = list.data?.data ?? [];
  const check = usePincodeStatus(value);
  const known = options.find((o) => o.code === value) ?? check.value;
  const place = pincodePlace(known);
  const problem = pincodeProblem(check.status);

  return (
    <Autocomplete<MasterValue, false, false, true>
      freeSolo
      options={options}
      filterOptions={(x) => x}
      disabled={disabled}
      size={size}
      inputValue={value}
      getOptionLabel={(o) => (typeof o === 'string' ? o : o.code)}
      onInputChange={(_e, v, reason) => {
        if (reason === 'reset') return;
        const digits = v.replace(/\D/g, '').slice(0, 6);
        onChange(digits, options.find((o) => o.code === digits) ?? null);
      }}
      onChange={(_e, v) => {
        if (v && typeof v !== 'string') onChange(v.code, v);
      }}
      renderOption={(props, o) => (
        <Box component="li" {...props} key={o.code}>
          <Typography variant="body2">{masterOptionText('pincodes', o)}</Typography>
        </Box>
      )}
      renderInput={(params) => (
        <TextField
          {...params}
          fullWidth
          label={label}
          error={error || !!problem}
          helperText={
            (error ? helperText : undefined) ??
            problem ??
            helperText ??
            (place.district
              ? [place.district, place.state].filter(Boolean).join(', ')
              : '6-digit postal code')
          }
          inputProps={{
            ...params.inputProps,
            inputMode: 'numeric',
            maxLength: 6,
            'data-testid': testId ?? 'masters.pincode',
          }}
        />
      )}
    />
  );
}

export interface MasterChoice<C extends string> {
  code: C;
  /** The master label, or null to let the form use its own label (the master list was not available). */
  label: string | null;
}

/**
 * Choices for a select whose values are fixed by an API (constitution, property type): the API codes that are active on the master
 * list for this tenant, in the API's order, with the master label. A code the tenant hid is left out, except the record's current
 * value, which is always kept so an old record still shows and saves. Without the master list (loading or error) every API code is
 * offered, so the form never blocks.
 */
export function masterChoices<C extends string>(
  apiCodes: readonly C[],
  values: MasterValue[] | undefined,
  current?: string | null,
): MasterChoice<C>[] {
  if (!values) return apiCodes.map((code) => ({ code, label: null }));
  const byCode = new Map(values.map((v) => [v.code, v]));
  return apiCodes
    .filter((code) => byCode.get(code)?.active || code === current)
    .map((code) => ({ code, label: byCode.get(code)?.label ?? null }));
}

/** masterChoices for a dataset, read from /v1/masters with hidden values included (to label a current value the tenant hid). */
export function useMasterChoices<C extends string>(
  dataset: MasterDataset,
  apiCodes: readonly C[],
  current?: string | null,
): MasterChoice<C>[] {
  const list = useQuery({
    queryKey: ['masters', dataset, 'choices'],
    queryFn: () =>
      apiFetch<MasterListResponse>(`/v1/masters/${dataset}`, {
        query: { limit: 200, includeInactive: 'true' },
      }),
    staleTime: 300_000,
    retry: false,
  });
  return masterChoices(apiCodes, list.isError ? undefined : list.data?.data, current);
}
