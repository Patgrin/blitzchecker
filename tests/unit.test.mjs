// Unit-Tests der reinen Logik (ohne Server): npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, diffDays, prepStart, weekStart, viennaDate, relDays, fmtDate } from '../app/js/lib/dates.js';
import { euro, fmtPoints, clock, duration, timePoints, gradePoints, level } from '../app/js/lib/points.js';
import { activeSeconds, timerState, currentStretch } from '../app/js/lib/timer.js';
import { needsPlusCheck } from '../app/js/lib/plus-check.js';
import { activePreparations, reminders, dayAgenda, prepPrompt, examPhrase } from '../app/js/lib/plan.js';

const rule = { grade_points: { schularbeit: [2000, 1000, 500, 0, 0], test: [500, 250, 150, 0, 0], portfolio: [1000, 500, 250, 0, 0], referat: [1000, 500, 250, 0, 0] } };

test('Datum: Lernbeginn bei 7 und 14 Tagen Vorlauf (auch über Jahres- und Sommerzeitgrenzen)', () => {
  const cases = [
    ['2026-12-10', '2026-12-03'], ['2027-01-13', '2027-01-06'], ['2027-01-22', '2027-01-15'], ['2027-01-29', '2027-01-22'],
    ['2027-04-02', '2027-03-26'], ['2027-04-06', '2027-03-30'], ['2027-04-16', '2027-04-09'], ['2027-06-03', '2027-05-27'],
    ['2027-06-11', '2027-06-04'], ['2027-06-18', '2027-06-11'],
  ];
  for (const [exam, start] of cases) assert.equal(prepStart(exam, 7), start);
  assert.equal(prepStart('2027-01-13', 14), '2026-12-30');
  assert.equal(addDays('2027-03-27', 1), '2027-03-28'); // Sommerzeitbeginn
  assert.equal(diffDays('2027-04-06', '2027-03-23'), 14);
  assert.equal(weekStart('2026-12-06'), '2026-11-30'); // Sonntag -> Montag davor
  assert.equal(weekStart('2026-11-30'), '2026-11-30');
});

test('Datum: Wiener Kalendertag', () => {
  assert.equal(viennaDate(Date.parse('2026-12-05T23:30:00Z')), '2026-12-06'); // UTC+1
  assert.equal(viennaDate(Date.parse('2027-06-30T22:30:00Z')), '2027-07-01'); // UTC+2
  assert.equal(relDays(7), 'in einer Woche');
  assert.equal(relDays(1), 'morgen');
  assert.equal(fmtDate('2026-12-10'), 'Do, 10.12.2026');
});

test('Punkte & Euro', () => {
  assert.equal(euro(2000), '20,00 €');
  assert.equal(euro(150), '1,50 €');
  assert.equal(euro(1000), '10,00 €');
  assert.equal(fmtPoints(1000), '1.000');
  assert.equal(euro(123456), '1.234,56 €');
  assert.equal(gradePoints(rule, 'schularbeit', 1), 2000);
  assert.equal(gradePoints(rule, 'test', 3), 150);
  assert.equal(gradePoints(rule, 'test', 5), 0);
  // Lernzeit: Blöcke à 20 min, Restzeit bleibt
  assert.deepEqual(timePoints(0, 600, 1200, 25), { points: 0, rest: 600 });
  assert.deepEqual(timePoints(600, 600, 1200, 25), { points: 25, rest: 0 });
  assert.deepEqual(timePoints(0, 59 * 60, 1200, 25), { points: 50, rest: 19 * 60 });
  assert.deepEqual(timePoints(19 * 60, 60, 1200, 25), { points: 25, rest: 0 });
  assert.equal(timePoints(0, 120 * 60, 1200, 25).points, 150);
  assert.equal(timePoints(0, 800 * 60, 1200, 25).points, 1000);
  assert.equal(timePoints(0, 60 * 60, 1200, 25).points, 75); // 0,75 € je Stunde
  assert.deepEqual(level(1500), { level: 2, progress: 500, of: 1000 });
  assert.equal(level(0).level, 1);
});

test('Timer: Pausen zählen nicht, Anzeige aus Zeitpunkten', () => {
  const t0 = Date.parse('2026-12-05T10:00:00Z');
  const ev = [
    { kind: 'start', at: new Date(t0).toISOString() },
    { kind: 'pause', at: new Date(t0 + 10 * 60e3).toISOString() },
    { kind: 'resume', at: new Date(t0 + 40 * 60e3).toISOString() },
  ];
  assert.equal(activeSeconds(ev, t0 + 45 * 60e3), 15 * 60);
  assert.equal(timerState(ev), 'running');
  assert.equal(currentStretch(ev, t0 + 45 * 60e3), 5 * 60);
  const stopped = [...ev, { kind: 'stop', at: new Date(t0 + 50 * 60e3).toISOString() }];
  assert.equal(activeSeconds(stopped, t0 + 999 * 60e3), 20 * 60);
  assert.equal(timerState(stopped), 'stopped');
  // Displaysperre: keine Ticks dazwischen – Ergebnis hängt nur von Zeitpunkten ab
  assert.equal(activeSeconds([{ kind: 'start', at: t0 }], t0 + 3 * 3600e3), 3 * 3600);
  assert.equal(clock(3725), '1:02:05');
  assert.equal(clock(65), '01:05');
  assert.equal(duration(19 * 60), '19 min');
});

test('Planung: aktive Vorbereitungen, Hinweise ohne Duplikate, Überschneidungen', () => {
  const subjects = [{ id: 's1', code: 'GWB' }, { id: 's2', code: 'M' }];
  const exams = [
    { id: 'e1', subject_id: 's1', kind: 'test', title: 'Test', exam_date: '2027-01-13', lead_days: null, status: 'planned', created_on: '2026-12-05' },
    { id: 'e2', subject_id: 's2', kind: 'schularbeit', title: 'Schularbeit', exam_date: '2027-01-15', lead_days: 14, status: 'planned', created_on: '2026-12-05' },
    { id: 'e3', subject_id: 's2', kind: 'test', title: 'Test', exam_date: '2027-01-08', lead_days: null, status: 'cancelled', created_on: '2026-12-05' },
  ];
  const tasks = [
    { id: 't1', exam_id: 'e1', due_date: '2027-01-06', title: 'Überblick verschaffen', minutes: 20 },
    { id: 't2', exam_id: 'e2', due_date: '2027-01-06', title: 'Selbst testen', minutes: 20 },
    { id: 't3', exam_id: 'e2', due_date: '2027-01-06', title: 'Erledigt', minutes: 20, done_at: '2027-01-06T10:00:00Z' },
  ];
  assert.equal(activePreparations(exams, '2027-01-05', 7).map((p) => p.exam.id).join(), 'e2');
  const act = activePreparations(exams, '2027-01-06', 7);
  assert.deepEqual(act.map((p) => p.exam.id), ['e1', 'e2']); // zeitlich sortiert, abgesagte nicht
  assert.equal(act[0].daysLeft, 7);
  // ohne „dein/deine“: passt für „der Test“ genauso wie für „die Schularbeit“
  const ph = examPhrase(exams[0], subjects[0]);
  assert.equal(prepPrompt(exams[0], subjects[0], 7), `${ph} ist in einer Woche. Starte heute mit einer kurzen Lerneinheit.`);
  assert.equal(prepPrompt(exams[0], subjects[0], 1), `Morgen steht an: ${ph}. Eine kurze Wiederholung reicht.`);
  assert.equal(prepPrompt(exams[0], subjects[0], 0), `Heute steht an: ${ph}. Viel Erfolg!`);
  assert.doesNotMatch(prepPrompt({ kind: 'schularbeit', title: 'Schularbeit' }, { name: 'Deutsch' }, 3), /\b[Dd]ein\b/);
  assert.equal(examPhrase({ kind: 'schularbeit', title: 'Schularbeit' }, { name: 'Deutsch' }), 'Schularbeit (Deutsch)');
  assert.equal(examPhrase({ kind: 'test', title: 'Vokabeltest' }, null), 'Vokabeltest');
  const r1 = reminders({ exams, tasks, subjects, today: '2027-01-06', defaultLead: 7 });
  const r2 = reminders({ exams, tasks, subjects, today: '2027-01-06', defaultLead: 7 });
  assert.deepEqual(r1.map((r) => r.key), r2.map((r) => r.key)); // stabil, keine Kopien
  assert.ok(r1.some((r) => r.key === 'prep:e1:2027-01-06'));
  assert.ok(!r1.some((r) => r.task?.id === 't3')); // erledigte nicht anmahnen
  assert.equal(dayAgenda(exams, tasks, '2027-01-06').length, 2); // Überschneidung sichtbar
  const dayBefore = reminders({ exams, tasks: [], subjects, today: '2027-01-12', defaultLead: 7 });
  assert.ok(dayBefore.some((r) => r.type === 'day_before' && r.exam.id === 'e1'));
});

test('Plus-Sicherheitsnetz: fragt nur bei abgelaufenem Abo nach, anfangs alle 5 min, später täglich', () => {
  const now = Date.parse('2026-12-27T12:00:00Z'), min = 60e3, day = 864e5;
  const exp = (ms) => ({ active: false, forever: false, expires_at: new Date(now - ms).toISOString() });
  assert.equal(needsPlusCheck(exp(min), 0, now), true);
  assert.equal(needsPlusCheck(exp(min), now - 4 * min, now), false);
  assert.equal(needsPlusCheck(exp(min), now - 5 * min, now), true);
  assert.equal(needsPlusCheck(exp(10 * day), now - 3 * 60 * min, now), false);
  assert.equal(needsPlusCheck(exp(10 * day), now - day, now), true);
  assert.equal(needsPlusCheck(exp(min), now + day, now), true, 'Uhr war verstellt');
  assert.equal(needsPlusCheck({ ...exp(min), active: true }, 0, now), false);
  assert.equal(needsPlusCheck({ active: false, expires_at: null }, 0, now), false, 'nie ein Abo');
  assert.equal(needsPlusCheck(exp(-day), 0, now), false, 'noch nicht abgelaufen');
  assert.equal(needsPlusCheck(undefined, 0, now), false);
});

test('Texte: echte Mehrzahl und Buchungstext für das Kind ohne Eurobetrag', async () => {
  const { plural, childLedgerReason } = await import('../app/js/lib/points.js');
  assert.equal(plural(1, 'Rückfrage', 'Rückfragen'), '1 Rückfrage');
  assert.equal(plural(2, 'Rückfrage', 'Rückfragen'), '2 Rückfragen');
  assert.equal(plural(0, 'Entwurf', 'Entwürfe'), '0 Entwürfe');
  assert.equal(plural(1, 'offener Wunsch', 'offene Wünsche'), '1 offener Wunsch');
  // alte Buchungen vom Server („Auszahlung 5.00 €“) zeigt die App dem Kind ohne Betrag
  assert.equal(childLedgerReason({ kind: 'payout', reason: 'Auszahlung 5.00 €' }), 'Taschengeld');
  assert.equal(childLedgerReason({ kind: 'payout', reason: 'Auszahlung 12,50 €' }), 'Taschengeld');
  assert.equal(childLedgerReason({ kind: 'payout', reason: 'Auszahlung 1.250,00 EUR' }), 'Taschengeld');
  assert.equal(childLedgerReason({ kind: 'payout', reason: 'Fürs Kino (5 €)' }), 'Fürs Kino');
  assert.equal(childLedgerReason({ kind: 'payout', reason: 'Taschengeld' }), 'Taschengeld');
  assert.equal(childLedgerReason({ kind: 'payout', reason: '' }), 'Taschengeld');
  // andere Buchungsarten bleiben unverändert
  assert.equal(childLedgerReason({ kind: 'bonus', reason: 'Für 5 € Einkauf geholfen' }), 'Für 5 € Einkauf geholfen');
  assert.equal(childLedgerReason({ kind: 'time', reason: null }), '');
});

test('Jedes Symbol aus ui.js liegt als Datei vor und ist im Service Worker eingetragen', async () => {
  const { readFileSync, existsSync } = await import('node:fs');
  const read = (p) => readFileSync(new URL(`../app/${p}`, import.meta.url), 'utf8');
  const ui = read('js/ui.js'), sw = read('sw.js');
  const names = [...new Set([...ui.match(/const EMOJI_ICONS = \{[\s\S]*?\};/)[0].matchAll(/: '([a-z]+)'/g)].map((m) => m[1]))];
  const webp = ui.match(/const WEBP = new Set\(\[(.*?)\]/)[1];
  assert.ok(names.length > 40);
  for (const n of names) {
    const ext = webp.includes(`'${n}'`) ? 'webp' : 'svg';
    assert.ok(existsSync(new URL(`../app/icons/ui/ico-${n}.${ext}`, import.meta.url)), `Datei fehlt: ${n}.${ext}`);
    assert.ok(sw.split('\n').some((l) => l.includes(`'${n}'`) && l.includes(`.${ext}`)), `fehlt in sw.js: ${n}`);
  }
});
