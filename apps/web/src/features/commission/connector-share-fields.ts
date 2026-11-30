// What the Calculate Commission dialog sends about the connector's share (P2-03). The share is optional: a value typed on purpose is a manual
// correction and wins; empty means "pay the connector's own configured share" (70% when it has none), which the API works out.
// Sending a default here once made every calculation pay 70% whatever the connector's own share was.

/** `connectorShareRate` only when a connector is chosen and a share was typed; otherwise nothing, so the API uses the connector's share. */
export function connectorShareFields(
  connectorId: string,
  shareText: string,
): { connectorShareRate?: number } {
  const text = shareText.trim();
  if (!connectorId.trim() || text === '') return {};
  const rate = Number(text);
  return Number.isFinite(rate) && rate >= 0 && rate <= 1 ? { connectorShareRate: rate } : {};
}
