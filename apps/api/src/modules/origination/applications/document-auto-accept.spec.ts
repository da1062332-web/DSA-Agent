// TEST-DOC-AUTO: which uploads the system accepts without review (document-auto-accept.ts). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { AUTO_ACCEPT_ACTOR, acceptedAutomatically, autoAcceptsUpload } from './document-auto-accept';

describe('TEST-DOC-AUTO document auto-accept', () => {
  it('TEST-DOC-AUTO-01 only a clean file uploaded by staff is accepted by rule', () => {
    expect(autoAcceptsUpload({ origin: 'STAFF', scanStatus: 'CLEAN' })).toBe(true);
    // Held files are never accepted, whoever sent them.
    expect(autoAcceptsUpload({ origin: 'STAFF', scanStatus: 'QUARANTINED' })).toBe(false);
    expect(autoAcceptsUpload({ origin: 'STAFF', scanStatus: 'INFECTED' })).toBe(false);
    // The connector portal, a DigiLocker pull and a provider still wait for a person.
    expect(autoAcceptsUpload({ origin: 'CONNECTOR', scanStatus: 'CLEAN' })).toBe(false);
    expect(autoAcceptsUpload({ origin: 'DIGILOCKER', scanStatus: 'CLEAN' })).toBe(false);
    expect(autoAcceptsUpload({ origin: 'PROVIDER', scanStatus: 'CLEAN' })).toBe(false);
  });

  it('TEST-DOC-AUTO-02 an item may take a replacement only while its acceptance was the system’s', () => {
    expect(acceptedAutomatically({ status: 'ACCEPTED', reviewed_by: AUTO_ACCEPT_ACTOR })).toBe(true);
    expect(acceptedAutomatically({ status: 'ACCEPTED', reviewed_by: 'usr_reviewer' })).toBe(false);
    expect(acceptedAutomatically({ status: 'WAIVED', reviewed_by: AUTO_ACCEPT_ACTOR })).toBe(false);
    expect(acceptedAutomatically({ status: 'SUBMITTED', reviewed_by: null })).toBe(false);
  });

  it('TEST-DOC-AUTO-03 the system actor is never a user id (the screens show it as System)', () => {
    expect(AUTO_ACCEPT_ACTOR.startsWith('SYSTEM:')).toBe(true);
  });
});
