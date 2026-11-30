// P4-06 TEST-MST-UI: business master picker text and the Configuration list merge. Owner: Vaibhav. No API calls.
import type { MasterOverride, MasterValue } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { masterChoices, masterOptionText, pincodePlace } from '../../shell/MasterPicker';
import { mergeRows } from './MastersPanel';

const v = (code: string, label: string, over: Partial<MasterValue> = {}): MasterValue => ({
  code,
  label,
  active: true,
  source: 'PLATFORM',
  attributes: {},
  ...over,
});

describe('P4-06 masters UI', () => {
  it('TEST-MST-UI01 pincodes and IFSC show the code with the label; short lists show the label only', () => {
    expect(masterOptionText('pincodes', v('411905', 'Pune, Maharashtra'))).toBe('411905 · Pune, Maharashtra');
    expect(masterOptionText('ifsc', v('TEST0000454', 'Test Bank Ltd, Alpha Nagar'))).toBe(
      'TEST0000454 · Test Bank Ltd, Alpha Nagar',
    );
    expect(masterOptionText('industries', v('TEXTILES', 'Textiles and garments'))).toBe(
      'Textiles and garments',
    );
  });

  it('TEST-MST-UI02 the admin list keeps hidden values, sorts by label and carries each override version', () => {
    const o: MasterOverride = {
      id: 'tmo_1',
      dataset: 'industries',
      code: 'TEXTILES',
      label: null,
      active: false,
      version: 3,
    };
    const rows = mergeRows(
      [
        v('TEXTILES', 'Textiles and garments', { active: false, source: 'OVERRIDDEN' }),
        v('SOLAR_EPC', 'Solar EPC contractors', { source: 'TENANT' }),
        v('AGRICULTURE', 'Agriculture and allied activities'),
      ],
      [o],
    );
    expect(rows.map((r) => r.code)).toEqual(['AGRICULTURE', 'SOLAR_EPC', 'TEXTILES']);
    expect(rows[2]).toMatchObject({ active: false, override: { version: 3 } });
    expect(rows[0]!.override).toBeNull();
  });

  it('TEST-MST-UI03 a known pincode gives district and state for the form; an unknown one gives nothing to fill', () => {
    expect(
      pincodePlace(
        v('411905', 'Pune, Maharashtra', { attributes: { district: 'Pune', state: 'Maharashtra' } }),
      ),
    ).toEqual({ district: 'Pune', state: 'Maharashtra' });
    expect(pincodePlace(null)).toEqual({ district: '', state: '' });
    expect(pincodePlace(v('411906', 'x', { attributes: { district: 7 } }))).toEqual({
      district: '',
      state: '',
    });
  });

  it('TEST-MST-UI04 API-bound choices: active master codes in API order with master labels; hidden left out except the current value', () => {
    const api = ['INDIVIDUAL', 'LLP', 'PRIVATE_LIMITED', 'HUF'] as const;
    const values = [
      v('PRIVATE_LIMITED', 'Private limited company'),
      v('INDIVIDUAL', 'Individual'),
      v('HUF', 'Hindu undivided family', { active: false, source: 'OVERRIDDEN' }),
      v('PRIVATE_LTD', 'Retired code', { active: false }),
    ];
    // LLP is not on the master list, HUF is hidden, PRIVATE_LTD is not an API code
    expect(masterChoices(api, values)).toEqual([
      { code: 'INDIVIDUAL', label: 'Individual' },
      { code: 'PRIVATE_LIMITED', label: 'Private limited company' },
    ]);
    // a record that already uses the hidden HUF keeps it
    expect(masterChoices(api, values, 'HUF').map((c) => c.code)).toEqual([
      'INDIVIDUAL',
      'PRIVATE_LIMITED',
      'HUF',
    ]);
  });

  it('TEST-MST-UI05 without the master list every API code is offered, so the form never blocks', () => {
    expect(masterChoices(['A', 'B'] as const, undefined)).toEqual([
      { code: 'A', label: null },
      { code: 'B', label: null },
    ]);
  });
});
