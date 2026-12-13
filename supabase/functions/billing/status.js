// Plus-Status aus der RevenueCat-Antwort ableiten (reine Funktion, siehe tests/billing.test.mjs).

/**
 * @param {Record<string, any> | null | undefined} sub  „subscriber“ aus GET /v1/subscribers/{id}
 * @param {{ entitlement?: string, allowSandbox?: boolean, now?: number }} [opts]
 * Testkäufe (Sandbox) zählen nur mit allowSandbox – sonst gäbe es Plus live gratis per Testkarte.
 */
export function plusFromSubscriber(sub, { entitlement = 'plus', allowSandbox = false, now = Date.now() } = {}) {
  const management_url = sub?.management_url ?? null;
  const ent = sub?.entitlements?.[entitlement];
  if (!ent) return { active: false, expires_at: null, cancelled_at: null, product_id: null, store: null, environment: null, management_url };
  const expires = ent.expires_date ?? null;
  const product = ent.product_identifier ?? null;
  const s = product ? sub.subscriptions?.[product] : null;
  const sandbox = s?.is_sandbox === true;
  return {
    active: (expires === null || Date.parse(expires) > now) && (!sandbox || allowSandbox),
    expires_at: expires,
    cancelled_at: s?.unsubscribe_detected_at ?? null, // gekündigt: Plus bleibt bis expires_at aktiv
    product_id: product,
    store: s?.store ?? null,
    environment: s ? (sandbox ? 'SANDBOX' : 'PRODUCTION') : null,
    management_url,
  };
}
