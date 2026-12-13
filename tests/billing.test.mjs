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
    active: true, expires_at: '2026-12-27T10:00:00Z', cancelled_at: null, product_id: 'pri_1', store: 'paddle',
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

test('Abgelaufen, unbefristet und ohne Entitlement', () => {
  assert.equal(plusFromSubscriber(subscriber(false, '2026-12-01T00:00:00Z'), { now }).active, false);
  assert.equal(plusFromSubscriber(subscriber(false, null), { now }).active, true);
  assert.equal(plusFromSubscriber({}, { now }).active, false);
  assert.equal(plusFromSubscriber(undefined, { now }).active, false);
});
