// P4-06 TEST-MST-T: the pincode and IFSC seed builder (owner: Vaibhav). No database. Rows are synthetic, shaped like the source files.
import { describe, expect, it } from 'vitest';
import { BANK_NAME_MISSING, ifscRows, parseCsv, pincodeRows, toSql, type Tally } from './build-master-seed';

const PINS = [
  'circlename,regionname,divisionname,officename,pincode,officetype,delivery,district,statename',
  'Circle A,Region A,Division A,Alpha Nagar S.O,411905,SO,Delivery,PUNE,MAHARASHTRA',
  'Circle A,Region A,Division A,"Beta Colony S.O",411916,SO,Delivery,PUNE,MAHARASHTRA',
  'Circle A,Region A,Division A,Gamma Wadi B.O,411905,BO,Delivery,PUNE,MAHARASHTRA',
  'x,x,x,Bad,12345,BO,Delivery,X,Y',
].join('\r\n');

const IFSC = [
  'BANK,IFSC,BRANCH,CENTRE,DISTRICT,STATE,MICR',
  'Test Bank Ltd,TEST0000454,"PUNE, ALPHA NAGAR",PUNE,PUNE,MAHARASHTRA,411999003',
  'Test Bank Ltd,bad,X,,,,',
  ',TSTB0000001,RTGS-HO,SURAT,SURAT,GUJARAT,',
].join('\n');

describe('P4-06 build-master-seed', () => {
  it('TEST-MST-T01 groups post offices by pincode, labels it district and state, and skips malformed pincodes', () => {
    const rows = pincodeRows(parseCsv(PINS));
    expect(rows.map((r) => r.code)).toEqual(['411905', '411916']);
    expect(rows[0]).toMatchObject({
      label: 'Pune, Maharashtra',
      metadata: { offices: ['Alpha Nagar', 'Gamma Wadi'] },
    });
  });

  it('TEST-MST-T06 a pincode that spans two districts keeps both, names both, and gives no single district to fill', () => {
    const csv = [
      'officename,pincode,district,statename',
      'Alpha B.O,400999,THANE,MAHARASHTRA',
      'Beta B.O,400999,THANE,MAHARASHTRA',
      'Gamma B.O,400999,PALGHAR,MAHARASHTRA',
      'Delta B.O,400998,NA,MAHARASHTRA',
    ].join(String.fromCharCode(10));
    const tally: Tally = {};
    const [noDistrict, two] = pincodeRows(parseCsv(csv), tally);
    expect(two).toMatchObject({ code: '400999', label: 'Thane / Palghar, Maharashtra' });
    expect(two!.metadata).toMatchObject({ districts: ['Thane', 'Palghar'], state: 'Maharashtra' });
    expect(two!.metadata.district).toBeUndefined();
    expect(noDistrict).toMatchObject({ code: '400998', label: 'Maharashtra' });
    expect(noDistrict!.metadata.district).toBeUndefined();
    expect(tally['note: pincode spans several districts (all kept)']).toBe(1);
    expect(tally['note: post office without a district (left empty)']).toBe(1);
  });

  it('TEST-MST-T02 reads bank and branch (a quoted comma is kept) and drops an invalid IFSC', () => {
    const tally: Tally = {};
    const rows = ifscRows(parseCsv(IFSC), tally).filter((r) => r.code === 'TEST0000454');
    expect(tally['rejected: malformed IFSC']).toBe(1);
    expect(rows[0]).toMatchObject({ code: 'TEST0000454', label: 'Test Bank Ltd, PUNE, ALPHA NAGAR' });
    expect(rows[0]!.metadata).toMatchObject({
      bank: 'Test Bank Ltd',
      branch: 'PUNE, ALPHA NAGAR',
      micr: '411999003',
    });
  });

  it('TEST-MST-T04 a row without a bank name is kept and flagged, never given a guessed name', () => {
    const tally: Tally = {};
    const row = ifscRows(parseCsv(IFSC), tally).find((r) => r.code === 'TSTB0000001')!;
    expect(row.label).toBe(`${BANK_NAME_MISSING}, RTGS-HO`);
    expect(row.metadata).toMatchObject({ bank: null, bankNameMissing: true, branch: 'RTGS-HO' });
    expect(tally['note: bank name missing (flagged)']).toBe(1);
  });

  it('TEST-MST-T05 the SQL names its source files and refuses a load that shrinks a list below 90 percent', () => {
    const out = toSql([{ dataset: 'ifsc', code: 'TEST0000454', label: 'x', metadata: {} }], {
      sources: [{ dataset: 'ifsc', file: 'IFSC.csv', sha256: 'abc123' }],
    });
    expect(out).toContain('-- Source ifsc: IFSC.csv sha256 abc123');
    expect(out).toMatch(/IF v_now > 0 AND 1 < v_now \* 0\.9 THEN/);
    expect(out.indexOf('Master load refused')).toBeLessThan(out.indexOf('INSERT INTO'));
  });

  it('TEST-MST-T03 the SQL escapes quotes, updates a row only when it differs and never deletes', () => {
    const out = toSql([{ dataset: 'pincodes', code: '411905', label: "D'Souza Nagar", metadata: {} }]);
    expect(out).toContain("'D''Souza Nagar'");
    expect(out).toMatch(/IS DISTINCT FROM EXCLUDED\.label/);
    expect(out).not.toMatch(/\bDELETE\b/);
  });
});
