// P4-07: the pieces are connected where the processes start, and the one place a file is sent to a vendor is not reachable for an Aadhaar card.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { EXTRACTABLE_DOCUMENT_TYPES, AADHAAR_DOCUMENT_TYPE } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';

const read = (file: string) => readFileSync(path.resolve(import.meta.dirname, '..', file), 'utf8');

describe('P4-07 wiring', () => {
  it('TEST-DOC-100 both the API process and the worker register the reading job, the relay hands scanned files to the reader, and the routes are mounted', () => {
    for (const file of ['src/server.ts', 'src/worker.ts']) {
      expect(read(file), file).toMatch(
        /registerHandler\(DOCUMENT_EXTRACT_JOB, createExtractionJobHandler\(deps\)\)/,
      );
    }
    expect(read('src/wiring.ts')).toMatch(/createExtractionSubscriber\(deps\)/);
    expect(read('src/modules/origination/applications/router.ts')).toMatch(
      /registerDocumentIntelligenceRoutes\(router, deps\)/,
    );
  });

  it('TEST-DOC-101 production wiring supplies the text reader, the DigiLocker port and a LOCAL covering engine, and the covering never goes through the registry', () => {
    const wiring = read('src/wiring.ts');
    expect(wiring).toMatch(/documentOcrPort: createDocumentOcrPort\(/);
    expect(wiring).toMatch(/digiLockerPort: createDigiLockerPort\(/);
    expect(wiring).toMatch(/aadhaarMasker: createAadhaarMaskingPort\(createTesseractEngine\(\)\)/);
    // The covering module imports no vendor adapter, no registry and no HTTP client: a picture it handles cannot leave the process.
    const masker = read('src/modules/origination/applications/aadhaar-mask.ts');
    const code = masker
      .split('\n')
      .filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*') && !l.trim().startsWith('/**'));
    expect(code.join('\n')).not.toMatch(/registry|executeOperation|fetch\(|https?:\/\/|XMLHttpRequest/);
    expect(code.filter((l) => /^import /.test(l)).join('\n')).not.toMatch(
      /integrations|vendor-http|node:https?|node:net|node:dgram/,
    );
  });

  it('TEST-DOC-102 only a PAN card and a bank statement can be sent to a vendor, and the Aadhaar type is never one of them', () => {
    expect(Object.keys(EXTRACTABLE_DOCUMENT_TYPES).sort()).toEqual(['BANK_STATEMENT', 'PAN_CARD']);
    expect(Object.keys(EXTRACTABLE_DOCUMENT_TYPES)).not.toContain(AADHAAR_DOCUMENT_TYPE);
    const extraction = read('src/modules/origination/applications/document-extraction.ts');
    // The one place the reader is called checks the type first.
    expect(extraction.indexOf('EXTRACTABLE_DOCUMENT_TYPES[String(v.document_type_code)]')).toBeLessThan(
      extraction.indexOf('ocr.recognise('),
    );
  });

  it('TEST-DOC-103 a DigiLocker pull is mounted, checks the Aadhaar rule, the consent and the connection before it fetches, and the customer authorisation reaches only the port', () => {
    expect(read('src/modules/origination/applications/document-intelligence.ts')).toMatch(
      /registerDigiLockerRoutes\(router, deps\)/,
    );
    expect(read('src/wiring.ts')).toMatch(/digiLockerPort: createDigiLockerPort\(/);
    const pull = read('src/modules/origination/applications/document-digilocker.ts');
    const fetchAt = pull.indexOf('port.fetchDocument(');
    expect(fetchAt).toBeGreaterThan(0);
    for (const before of [
      'AADHAAR_NOT_PULLED',
      'deps.consentPort.findActive(',
      'port.isConfigured(',
      'assertMalwareScannerReady(deps)',
    ]) {
      const at = pull.indexOf(before);
      expect(at, before).toBeGreaterThan(0);
      expect(at, before).toBeLessThan(fetchAt);
    }
    // The authorisation is read in exactly two places: handed to the port, and left out of what the idempotency record is made from.
    const code = pull.split('\n').filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*'));
    const uses = code.filter((l) => l.includes('input.authorizationRef'));
    expect(uses.map((l) => l.trim())).toEqual(['authorizationRef: input.authorizationRef,']);
    expect(
      code
        .filter((l) => /authorizationRef/.test(l) && !l.includes('input.authorizationRef'))
        .every((l) => l.includes("field: 'authorizationRef'")),
    ).toBe(true);
  });
});
