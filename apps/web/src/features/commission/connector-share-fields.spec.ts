// TEST-COM-P203-UI: the connector share the Calculate Commission dialog sends (P2-03).
import { describe, expect, it } from 'vitest';
import { connectorShareFields } from './connector-share-fields';

describe('TEST-COM-P203-UI connectorShareFields', () => {
  it('TEST-COM-P203-UI-01 an empty share sends nothing, so the connector’s own share is used', () => {
    expect(connectorShareFields('con_1', '')).toEqual({});
    expect(connectorShareFields('con_1', '   ')).toEqual({});
  });

  it('TEST-COM-P203-UI-02 a share typed on purpose is sent as a manual correction', () => {
    expect(connectorShareFields('con_1', '0.5')).toEqual({ connectorShareRate: 0.5 });
    expect(connectorShareFields('con_1', '1')).toEqual({ connectorShareRate: 1 });
    expect(connectorShareFields('con_1', '0')).toEqual({ connectorShareRate: 0 });
  });

  it('TEST-COM-P203-UI-03 no connector means no share is sent, even if one was typed', () => {
    expect(connectorShareFields('', '0.7')).toEqual({});
  });

  it('TEST-COM-P203-UI-04 a share outside 0 to 1 or not a number is not sent', () => {
    expect(connectorShareFields('con_1', '1.5')).toEqual({});
    expect(connectorShareFields('con_1', '-0.1')).toEqual({});
    expect(connectorShareFields('con_1', 'abc')).toEqual({});
  });
});
