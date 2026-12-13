// Plus-Status aus der RevenueCat-Antwort ableiten (reine Funktion, siehe tests/billing.test.mjs).

/** Schonfrist nach einer fehlgeschlagenen Zahlung. RevenueCat selbst gewährt den ganzen neuen Zeitraum (bis zu einem Jahr). */
const GRACE_DAYS = 14;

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
  if (!ent) return { active: false, expires_at: null, cancelled_at: null, billing_issue_at: null, product_id: null, store: null, environment: null, management_url };
  const product = ent.product_identifier ?? null;
  const s = product ? sub.subscriptions?.[product] : null;
  const sandbox = s?.is_sandbox === true;
  let expires = ent.expires_date ?? null;
  // Nur solange das Abo noch läuft; hat Paddle es nach erfolglosen Versuchen beendet, hilft eine neue Karte nicht mehr.
  const issue = expires === null || Date.parse(expires) > now ? s?.billing_issues_detected_at ?? null : null;
  if (issue) { // Zahlung offen: höchstens bis zum Ende der Schonfrist (gespeichert, damit Plus auch ohne weitere Meldung endet)
    const end = Date.parse(issue) + GRACE_DAYS * 864e5;
    if (expires === null || Date.parse(expires) > end) expires = new Date(end).toISOString();
  }
  return {
    active: (expires === null || Date.parse(expires) > now) && (!sandbox || allowSandbox) && !fullyRefunded(s),
    expires_at: expires,
    // gekündigt: Plus bleibt bis expires_at aktiv. Bei fehlgeschlagener Zahlung setzt RevenueCat das Feld auch ohne Kündigung.
    cancelled_at: issue ? null : s?.unsubscribe_detected_at ?? null,
    billing_issue_at: issue,
    product_id: product,
    store: s?.store ?? null,
    environment: s ? (sandbox ? 'SANDBOX' : 'PRODUCTION') : null,
    management_url,
  };
}
