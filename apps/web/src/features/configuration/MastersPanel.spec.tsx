// P4-06 TEST-MST-UI: business master picker text and the Configuration list merge. Owner: Vaibhav. No API calls.
import type { MasterOverride, MasterValue } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import { masterOptionText, pincodePlace } from '../../shell/MasterPicker';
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
});
