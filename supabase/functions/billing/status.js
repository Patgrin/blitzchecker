// Plus-Status aus der RevenueCat-Antwort ableiten (reine Funktion, siehe tests/billing.test.mjs).

/**
 * Laufender Zeitraum vollständig erstattet? Bei Paddle setzt RevenueCat dann nur refunded_at und den Preis auf 0,
 * das Entitlement läuft weiter. Teilerstattungen (Restpreis > 0) und Erstattungen früherer Zeiträume zählen nicht.
 * @param {Record<string, any> | null | undefined} s  Eintrag aus subscriber.subscriptions
 */
function fullyRefunded(s) {
  if (!s?.refunded_at || s.price?.amount > 0) return false;
  return !s.purchase_date || Date.parse(s.refunded_at) >= Date.parse(s.purchase_date);
}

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
    active: (expires === null || Date.parse(expires) > now) && (!sandbox || allowSandbox) && !fullyRefunded(s),
    expires_at: expires,
    cancelled_at: s?.unsubscribe_detected_at ?? null, // gekündigt: Plus bleibt bis expires_at aktiv
    product_id: product,
    store: s?.store ?? null,
    environment: s ? (sandbox ? 'SANDBOX' : 'PRODUCTION') : null,
    management_url,
  };
}
