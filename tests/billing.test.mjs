// Blitzchecker Plus: Abo-Status aus der RevenueCat-Antwort, insbesondere die Sperre für Testkäufe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plusFromSubscriber } from '../supabase/functions/billing/status.js';

const now = Date.parse('2026-12-13T12:00:00Z');
const subscriber = (is_sandbox, expires_date = '2026-12-27T10:00:00Z') => ({
  management_url: 'https://example.com/portal',
  entitlements: { plus: { expires_date, product_identifier: 'pri_1' } },
  subscriptions: { pri_1: { is_sandbox, store: 'paddle' } },
});

test('Echter Kauf schaltet Plus frei', () => {
  assert.deepEqual(plusFromSubscriber(subscriber(false), { now }), {
    active: true, expires_at: '2026-12-27T10:00:00Z', cancelled_at: null, billing_issue_at: null, product_id: 'pri_1', store: 'paddle',
    environment: 'PRODUCTION', management_url: 'https://example.com/portal' });
});

test('Testkauf (Sandbox) zählt standardmäßig nicht', () => {
  const p = plusFromSubscriber(subscriber(true), { now });
  assert.equal(p.active, false);
  assert.equal(p.environment, 'SANDBOX');
});

test('Testkauf zählt nur mit allowSandbox und nur bis zum Ablauf', () => {
  assert.equal(plusFromSubscriber(subscriber(true), { now, allowSandbox: true }).active, true);
  assert.equal(plusFromSubscriber(subscriber(true, '2026-12-01T00:00:00Z'), { now, allowSandbox: true }).active, false);
});

test('Gekündigt: Plus bleibt bis zum Ablauf aktiv, Kündigung wird gemeldet', () => {
  const sub = subscriber(false);
  sub.subscriptions.pri_1.unsubscribe_detected_at = '2026-12-13T11:35:21Z';
  const p = plusFromSubscriber(sub, { now });
  assert.equal(p.active, true);
  assert.equal(p.cancelled_at, '2026-12-13T11:35:21Z');
  assert.equal(plusFromSubscriber(sub, { now: Date.parse('2026-12-28T00:00:00Z') }).active, false);
});

test('Zahlung fehlgeschlagen: 14 Tage Schonfrist, keine Anzeige als Kündigung', () => {
  const failed = (expires, at) => {
    const sub = subscriber(false, expires); // Werte aus dem Sandbox-Test: RevenueCat meldet zusätzlich eine „Kündigung“
    Object.assign(sub.subscriptions.pri_1, { purchase_date: '2026-12-13T15:39:07Z', price: { amount: 0, currency: 'EUR' }, refunded_at: null,
      billing_issues_detected_at: '2026-12-13T15:40:01Z', unsubscribe_detected_at: '2026-12-13T15:40:06Z' });
    return plusFromSubscriber(sub, { now: Date.parse(at) });
  };
  const p = failed('2027-01-13T15:39:07Z', '2026-12-13T16:00:00Z');
  assert.equal(p.active, true);
  assert.equal(p.cancelled_at, null);
  assert.equal(p.billing_issue_at, '2026-12-13T15:40:01Z');
  assert.equal(p.expires_at, '2026-12-27T15:40:01.000Z');
  assert.equal(failed('2027-12-13T15:39:07Z', '2026-12-28T00:00:00Z').active, false, 'Jahresabo: nach 14 Tagen Schluss');
  assert.equal(failed('2026-12-20T00:00:00Z', '2026-12-13T16:00:00Z').expires_at, '2026-12-20T00:00:00Z', 'früheres Ende bleibt');
  const over = failed('2026-12-20T00:00:00Z', '2026-12-21T00:00:00Z');
  assert.deepEqual([over.active, over.billing_issue_at], [false, null], 'Abo von Paddle beendet: normaler Neukauf');
});

test('Erstattung: volle beendet Plus sofort, Teilerstattung und frühere Zeiträume nicht', () => {
  const refunded = (over) => {
    const sub = subscriber(false, '2027-12-13T11:57:16Z');
    Object.assign(sub.subscriptions.pri_1, { purchase_date: '2026-12-13T11:57:16Z', refunded_at: '2026-12-13T12:10:01Z', price: { amount: 0, currency: 'EUR' }, ...over });
    return plusFromSubscriber(sub, { now: Date.parse('2026-12-13T12:30:00Z') }).active;
  };
  assert.equal(refunded({}), false, 'volle Erstattung (Werte aus dem Sandbox-Test)');
  assert.equal(refunded({ price: { amount: 30, currency: 'EUR' } }), true, 'Teilerstattung');
  assert.equal(refunded({ purchase_date: '2026-12-13T12:20:00Z', price: { amount: 39.99, currency: 'EUR' } }), true, 'danach neu bezahlt');
  assert.equal(refunded({ refunded_at: null }), true, 'Testphase: Preis 0, aber nichts erstattet');
});

test('Abgelaufen, unbefristet und ohne Entitlement', () => {
  assert.equal(plusFromSubscriber(subscriber(false, '2026-12-01T00:00:00Z'), { now }).active, false);
  assert.equal(plusFromSubscriber(subscriber(false, null), { now }).active, true);
  assert.equal(plusFromSubscriber({}, { now }).active, false);
  assert.equal(plusFromSubscriber(undefined, { now }).active, false);
});
