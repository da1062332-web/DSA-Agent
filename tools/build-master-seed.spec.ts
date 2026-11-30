// P4-06 TEST-MST-T: the pincode and IFSC seed builder (owner: Vaibhav). No database. Rows are synthetic, shaped like the source files.
import { describe, expect, it } from 'vitest';
import { ifscRows, parseCsv, pincodeRows, toSql } from './build-master-seed';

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

  it('TEST-MST-T02 reads bank and branch (a quoted comma is kept) and drops an invalid IFSC', () => {
    const rows = ifscRows(parseCsv(IFSC));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ code: 'TEST0000454', label: 'Test Bank Ltd, PUNE, ALPHA NAGAR' });
    expect(rows[0]!.metadata).toMatchObject({
      bank: 'Test Bank Ltd',
      branch: 'PUNE, ALPHA NAGAR',
      micr: '411999003',
    });
  });

  it('TEST-MST-T03 the SQL escapes quotes, updates a row only when it differs and never deletes', () => {
    const out = toSql([{ dataset: 'pincodes', code: '411905', label: "D'Souza Nagar", metadata: {} }]);
    expect(out).toContain("'D''Souza Nagar'");
    expect(out).toMatch(/IS DISTINCT FROM EXCLUDED\.label/);
    expect(out).not.toMatch(/\bDELETE\b/);
  });
});
