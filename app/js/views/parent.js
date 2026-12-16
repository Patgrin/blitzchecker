// Elternansicht: Prüfliste, Auszahlungen, Buchungen, Termine, Übersicht, Verwaltung.
import { h, action, go, toast, showError, confirmDialog, modal, field, select, empty, badge, promptDialog, query, plain } from '../ui.js';
import { call, rows, sb, adminAction, serverNow, authMessage, passwordProblem } from '../api.js';
import { todayISO, fmtDate, fmtDateTime, addDays, monthName, prepStart, relDays } from '../lib/dates.js';
import { duration, euro, fmtPoints, plural, KIND_LABEL, LEDGER_LABEL, STATUS_LABEL, timePoints, gradePoints, FLAG_LABEL } from '../lib/points.js';
import { examLabel, examPhrase, leadOf } from '../lib/plan.js';
import { state, subjectById, subjectChip, statusBadge, flagBadges, pointsLine, photoStrip, sessionSummary, achievementTitle, memberName, children, loadBase, ruleExplanation, installHelp, downloadCsv } from './common.js';
import { calendarView, examPage } from './child.js';
import { pushCard } from '../push.js';
import { startTour } from '../tour.js';
import { isPlus, requirePlus, plusBadge, plusCard, plusDialog, applyPlus } from '../plus.js';
import { deleteServerPhoto } from '../photos.js';

const fam = () => state.family;

function selectedChild() {
  const kids = children();
  const saved = localStorage.getItem('lh-child');
  return kids.find((k) => k.user_id === saved)?.user_id ?? kids[0]?.user_id ?? null;
}
function childPicker(onChange) {
  const kids = children();
  if (kids.length <= 1) return null;
  const sel = select(kids.map((k) => [k.user_id, k.display_name]), selectedChild());
  sel.addEventListener('change', () => { localStorage.setItem('lh-child', sel.value); onChange(); });
  return h('label', { class: 'row' }, h('span', { class: 'lbl' }, 'Kind:'), sel);
}

/** Eltern: einzelnes Nachweisfoto endgültig entfernen (Datei und Eintrag). Punkte und Freigaben bleiben unverändert. */
const deletePhoto = (after) => async (p) => {
  if (!(await confirmDialog('Dieses Foto endgültig löschen? Punkte und Freigaben bleiben unverändert.', { ok: 'Löschen', danger: true }))) return;
  try { await deleteServerPhoto(p); toast('Foto gelöscht', 'ok'); after?.(); } catch (e) { showError(e); }
};
function needChild(view) {
  if (selectedChild()) return false;
  view.replaceChildren(h('section', { class: 'card' }, h('h2', null, 'Willkommen!'),
    h('p', null, 'Legt zuerst ein Kinderkonto an. Danach tragt ihr unter 📅 Termine die nächsten Schularbeiten und Tests ein – die Vorbereitung plant Blitzchecker automatisch.'),
    h('a', { class: 'btn primary', href: '#/verwaltung' }, 'Kinderkonto anlegen')));
  return true;
}

// ---------------------------------------------------------------------------
// Prüfliste
// ---------------------------------------------------------------------------
export async function parentReview(view) {
  if (needChild(view)) return;
  const [sessions, achs, payouts, wishes, missing] = await Promise.all([
    rows(sb.from('sessions').select('*').eq('status', 'submitted').order('submitted_at')),
    rows(sb.from('achievements').select('*').eq('status', 'submitted').order('submitted_at')),
    rows(sb.from('payout_requests').select('*').eq('status', 'requested')),
    rows(sb.from('reward_redemptions').select('id').eq('status', 'requested')),
    call('missing_grades').catch(() => []),   // nur ein Hinweis: darf die Prüfliste nie verhindern
  ]);
  const ids = sessions.map((s) => s.id), aids = achs.map((a) => a.id);
  const photos = ids.length || aids.length ? await rows(sb.from('photos').select('*').is('deleted_at', null)
    .or([ids.length ? `session_id.in.(${ids.join(',')})` : null, aids.length ? `achievement_id.in.(${aids.join(',')})` : null].filter(Boolean).join(','))) : [];
  const reload = () => parentReview(view);
  view.replaceChildren(
    h('h1', null, 'Prüfliste'),
    payouts.length || wishes.length ? h('a', { class: 'card alert', href: '#/auszahlungen' }, `🎁 ${plural(payouts.length + wishes.length, 'offener Wunsch', 'offene Wünsche')}`) : null,
    !sessions.length && !achs.length ? empty('Alles erledigt – nichts zu prüfen. 👍') : null,
    ...sessions.map((s) => sessionReviewCard(s, photos.filter((p) => p.session_id === s.id), reload)),
    ...achs.map((a) => achievementReviewCard(a, photos.filter((p) => p.achievement_id === a.id), reload)),
    missingGradesCard(missing, reload),
  );
}

/** Prüfungen, die mindestens 2 Tage vorbei sind und noch keine eingereichte Note haben */
function missingGradesCard(list, reload) {
  if (!list.length) return null;
  return h('section', { class: 'card' }, h('h2', null, '🏆 Noten noch nicht eingetragen'),
    h('p', { class: 'muted small' }, 'Fragt kurz nach, ob die Arbeit schon zurück ist – oder tragt die Note selbst nach.'),
    list.map((m) => h('div', { class: 'reminder' },
      h('div', null, h('b', null, `${memberName(m.child_id)}: ${examPhrase(m, subjectById(m.subject_id))}`), ` war ${relDays(-m.days_ago)}.`),
      h('div', { class: 'row wrap' },
        action('Note nachtragen', async () => { if (await addGradeDialog(m.child_id, { ...m, id: m.exam_id })) reload(); }, 'btn primary small'),
        action('Noch nicht zurück', async () => {
          await call('snooze_grade_reminder', { p_exam: m.exam_id });
          toast('Nächste Erinnerung in 3 Tagen.'); reload();
        }, 'btn ghost small'),
        action('Keine Note', async () => {
          if (!(await confirmDialog('Für diesen Termin kommt keine Note? Dann erinnern wir euch und euer Kind nicht mehr daran.', { ok: 'Nicht mehr erinnern' }))) return;
          await call('snooze_grade_reminder', { p_exam: m.exam_id, p_never: true }); reload();
        }, 'btn ghost small')))));
}

/** Eltern tragen eine Note nach: sofort freigegeben. exam = verknüpfter Prüfungstermin (optional). Liefert true, wenn gespeichert. */
async function addGradeDialog(child, exam = null) {
  const id = crypto.randomUUID();   // eine Kennung je Dialog: ein zweiter Versuch bucht nicht doppelt
  const exams = exam ? [] : await rows(sb.from('exams').select('*').eq('child_id', child).eq('status', 'planned').lte('exam_date', todayISO()).order('exam_date', { ascending: false }).limit(30));
  const res = await modal((close) => {
    let kind = exam?.kind ?? 'schularbeit', grade = null, ungraded = false;
    const subj = select(state.subjects.map((s) => [s.id, s.name]), exam?.subject_id ?? state.subjects[0]?.id);
    const title = h('input', { value: exam?.title ?? '', maxlength: 80, placeholder: 'z. B. 2. Schularbeit' });
    const date = h('input', { type: 'date', value: exam?.exam_date ?? todayISO(), max: todayISO() });
    const examSel = select([['', '– kein Termin –'], ...exams.map((e) => [e.id, `${examLabel(e, subjectById(e.subject_id))} ${fmtDate(e.exam_date, { year: false })}`])], '');
    const pts = h('input', { type: 'number', min: 0, step: 50, value: 0 });
    const reason = h('textarea', { rows: 2, placeholder: 'z. B. Sehr gut vorbereitet' });
    const own = h('div', null, field('Punkte', pts, 'Unbenotet: Ihr legt die Belohnung fest (0 ist möglich).'), field('Begründung (Pflicht)', reason));
    const ack = h('input', { type: 'checkbox' });
    const ackRow = h('label', { class: 'check warn hidden' }, ack, ' Eine ähnliche Leistung ist schon eingetragen oder wartet auf Freigabe. Ich habe geprüft, dass es eine andere ist.');
    const kindBox = h('div', { class: 'chips' }), gradeBox = h('div', { class: 'grades' }), preview = h('div', { class: 'preview' });
    const render = () => {
      const free = ['portfolio', 'referat'].includes(kind);
      if (!free) ungraded = false;
      kindBox.replaceChildren(...Object.entries(KIND_LABEL).map(([k, l]) => h('button', { type: 'button', class: `chip-btn ${kind === k ? 'on' : ''}`, onclick: () => { kind = k; render(); } }, l)));
      gradeBox.replaceChildren(...[1, 2, 3, 4, 5, 6].map((g) => h('button', { type: 'button', class: `grade g${g} ${grade === g ? 'on' : ''}`, 'aria-label': `Note ${g}`, onclick: () => { grade = g; ungraded = false; render(); } }, g)),
        ...(free ? [h('button', { type: 'button', class: `chip-btn ${ungraded ? 'on' : ''}`, onclick: () => { ungraded = true; grade = null; render(); } }, 'unbenotet')] : []));
      own.classList.toggle('hidden', !ungraded);
      preview.classList.toggle('hidden', ungraded);
      preview.replaceChildren(grade ? h('span', null, 'Wird gutgeschrieben: ', pointsLine(gradePoints(state.rule, kind, grade))) : h('span', { class: 'muted' }, 'Note wählen'));
    };
    examSel.addEventListener('change', () => {
      const e = exams.find((x) => x.id === examSel.value);
      if (!e) return;
      kind = e.kind; subj.value = e.subject_id; title.value = e.title; date.value = e.exam_date; render();
    });
    render();
    return h('div', null, h('h3', null, '🏆 Note nachtragen'),
      h('p', { class: 'muted small' }, `Für ${memberName(child)}. Die Note ist sofort freigegeben, ein Foto ist nicht nötig.`),
      exam ? h('p', { class: 'info' }, `Termin: ${examPhrase(exam, subjectById(exam.subject_id))} am ${fmtDate(exam.exam_date)}`)
        : h('div', null, exams.length ? field('Termin', examSel) : null, h('div', { class: 'lbl' }, 'Art'), kindBox, field('Fach', subj), field('Titel', title), field('Datum', date)),
      h('div', { class: 'lbl' }, 'Note'), gradeBox, preview, own, ackRow,
      h('div', { class: 'row end' }, h('button', { class: 'btn ghost', onclick: () => close() }, 'Abbrechen'),
        action('Nachtragen', async () => {
          if (!title.value.trim()) { title.focus(); throw new Error('Bitte einen Titel eingeben.'); }
          if (!date.value) { date.focus(); throw new Error('Bitte ein Datum wählen.'); }
          if (!ungraded && !grade) throw new Error('Bitte eine Note wählen.');
          if (ungraded && !(Number.isInteger(+pts.value) && +pts.value >= 0)) { pts.focus(); throw new Error('Bitte ganze Punkte eingeben (0 oder mehr).'); }
          if (ungraded && reasonMissing(reason)) return;
          try {
            close(await call('parent_add_achievement', { p_id: id, p_child: child, p_kind: kind, p_subject: subj.value, p_title: title.value.trim(), p_date: date.value,
              p_grade: ungraded ? null : grade, p_ungraded: ungraded, p_exam: exam?.id ?? (examSel.value || null),
              p_points: ungraded ? +pts.value : null, p_reason: ungraded ? reason.value.trim() : null, p_ack_duplicate: ack.checked }));
          } catch (e) { if (e.hint === 'DUPLICATE') ackRow.classList.remove('hidden'); throw e; }
        }, 'btn primary')));
  });
  if (!res) return false;
  toast(res.points_awarded ? `Note nachgetragen – ${fmtPoints(res.points_awarded)} Punkte gutgeschrieben` : 'Note nachgetragen', 'ok');
  return true;
}

function sessionReviewCard(s, photos, reload) {
  const compare = h('div');
  const exam = s.exam_id ? h('small', { class: 'muted' }, 'Termin verknüpft') : null;
  return h('section', { class: 'card review' },
    h('div', { class: 'row between' }, h('b', null, `📚 ${memberName(s.child_id)} – Lerneinheit`), statusBadge(s.status)),
    sessionSummary(s), exam,
    h('div', null, flagBadges(s.flags)),
    s.flags.includes('long') ? h('p', { class: 'warn small' }, `Diese Einheit ist länger als ${duration(fam().long_session_seconds)}. Bitte die Dauer prüfen – sie wird weder gekürzt noch automatisch gestoppt.`) : null,
    s.flags.some((f) => f === 'offline' || f === 'conflict') ? h('p', { class: 'warn small' }, 'Zeiten wurden offline auf dem Gerät erfasst' + (s.flags.includes('conflict') ? ' und waren widersprüchlich (angepasst)' : '') + '. Bitte prüfen.') : null,
    s.note ? h('p', null, '„', s.note, '“') : null,
    s.no_photo ? h('p', { class: 'info' }, '🗣️ Ohne Foto – bitte persönlich bestätigen: ', h('b', null, s.no_photo_desc)) : null,
    photos.length ? photoStrip(photos, { onDelete: deletePhoto(reload) }) : (s.no_photo ? null : h('p', { class: 'muted' }, 'Keine Fotos.')),
    compare,
    h('div', { class: 'row wrap end' },
      h('button', { class: 'btn ghost small', onclick: async () => {
        if (!requirePlus('Den Foto-Vergleich mit früheren Einheiten gibt es mit Plus.')) return;
        const prev = await rows(sb.from('sessions').select('*').eq('child_id', s.child_id).eq('subject_id', s.subject_id).eq('status', 'approved').neq('id', s.id).order('learn_date', { ascending: false }).limit(3));
        const pp = prev.length ? await rows(sb.from('photos').select('*').in('session_id', prev.map((x) => x.id)).is('deleted_at', null)) : [];
        compare.replaceChildren(h('div', { class: 'compare' }, h('h4', null, 'Frühere Einheiten im selben Fach'),
          prev.length ? prev.map((x) => h('div', null, sessionSummary(x), photoStrip(pp.filter((p) => p.session_id === x.id), { compareHint: false }))) : empty('Keine früheren Einheiten.')));
      } }, 'Mit früheren vergleichen', isPlus() ? null : plusBadge()),
      action('Rückfrage', async () => {
        const m = await promptDialog('Rückfrage stellen', { label: 'Was soll ergänzt werden?', ok: 'Senden',
          onSubmit: (t) => call('review_session', { p_session: s.id, p_action: 'query', p_message: t }) });
        if (!m) return;
        toast('Rückfrage gesendet'); reload();
      }, 'btn secondary'),
      action('Ablehnen', async () => {
        const m = await promptDialog('Ablehnen', { label: 'Kurze Erklärung für euer Kind', ok: 'Ablehnen',
          onSubmit: (t) => call('review_session', { p_session: s.id, p_action: 'rejected', p_message: t }) });
        if (!m) return;
        toast('Abgelehnt'); reload();
      }, 'btn ghost'),
      action('✅ Freigeben …', () => approveSessionDialog(s, reload), 'btn primary')));
}

// Pflicht-Begründung: der Server verlangt mind. 3 Zeichen. Vorab prüfen, damit der Dialog offen bleibt.
function reasonMissing(el) {
  if (el.value.trim().length >= 3) return false;
  toast('Bitte einen Grund angeben (mind. 3 Zeichen).', 'error'); el.focus();
  return true;
}

async function approveSessionDialog(s, reload) {
  const ov = await call('child_overview', { p_child: s.child_id });
  const needAck = s.flags.some((f) => ['long', 'offline', 'conflict'].includes(f));
  const result = await modal((close) => {
    const measured = s.measured_seconds ?? 0;
    let changed = false;
    const min = h('input', { type: 'number', min: 0, max: 1440, step: 1, value: Math.round(measured / 60) });
    const reason = h('textarea', { rows: 2, placeholder: 'z. B. Timer lief nach dem Lernen weiter' });
    const reasonField = field('Grund der Korrektur (Pflicht)', reason);
    reasonField.classList.add('hidden');
    const ack = h('input', { type: 'checkbox' });
    const prev = h('p', { class: 'info' });
    const secs = () => (changed ? Math.round(+min.value * 60) : measured);
    const upd = () => {
      const r = timePoints(ov.bank_seconds, secs(), ov.block_seconds, ov.points_per_block);
      prev.textContent = `Bestätigt: ${duration(secs())}. Dadurch ${fmtPoints(r.points)} neue Punkte; Restzeit danach ${duration(r.rest)}.` +
        (ov.legacy_bank.length ? ' (Zusätzlich wird ältere Restzeit zum früheren Satz aufgefüllt.)' : '');
      reasonField.classList.toggle('hidden', !changed);
    };
    min.addEventListener('input', () => { changed = Math.round(+min.value * 60) !== measured; upd(); });
    upd();
    return h('div', null, h('h3', null, 'Lerneinheit freigeben'),
      sessionSummary(s),
      field('Bestätigte Lernzeit (Minuten)', min, `Gemessen: ${duration(measured)}. Nur ändern, wenn die Zeit nicht stimmt.`),
      reasonField,
      needAck ? h('label', { class: 'check warn' }, ack, ` Ich habe die markierte Dauer/Zeit ausdrücklich geprüft (${s.flags.map((f) => FLAG_LABEL[f]).join(', ')}).`) : null,
      prev,
      h('div', { class: 'row end' }, h('button', { class: 'btn ghost', onclick: () => close() }, 'Abbrechen'),
        action('Freigeben', async () => {
          if (needAck && !ack.checked) throw new Error('Bitte die Prüfung bestätigen.');
          if (changed && !(+min.value >= 0 && +min.value <= 1440)) { min.focus(); throw new Error('Bitte eine Lernzeit zwischen 0 und 1.440 Minuten eingeben.'); }
          if (changed && reason.value.trim().length < 3) { reason.focus(); throw new Error('Bitte einen Grund angeben.'); }
          // Erst nach der Antwort des Servers schließen: bei einem Fehler bleiben die Eingaben erhalten
          close(await call('approve_session', { p_session: s.id, p_confirmed_seconds: secs(), p_correction_reason: changed ? reason.value.trim() : null, p_ack_flags: ack.checked }));
        }, 'btn primary')));
  });
  if (!result) return;
  toast(`Freigegeben${result.points_awarded ? ` – ${fmtPoints(result.points_awarded)} Punkte gutgeschrieben` : ' – Zeit dem Restzeit-Konto gutgeschrieben'}`, 'ok');
  reload();
}

function achievementReviewCard(a, photos, reload) {
  const dupBox = h('div');
  call('achievement_duplicates', { p_id: a.id }).then((d) => {
    if (d?.length) dupBox.replaceChildren(h('p', { class: 'warn small' }, `⚠️ Mögliche Doppeleinreichung: ${plural(d.length, 'weiterer Eintrag', 'weitere Einträge')} mit gleichem Fach, Typ, Titel und Datum (${d.map((x) => STATUS_LABEL[x.status]).join(', ')}).`));
  }).catch(() => {});
  return h('section', { class: 'card review' },
    h('div', { class: 'row between' }, h('b', null, `🏆 ${memberName(a.child_id)} – ${achievementTitle(a)}`), statusBadge(a.status)),
    h('p', null, subjectChip(a.subject_id), ` ${fmtDate(a.achieved_on)} · `, a.ungraded ? h('b', null, 'unbenotet') : h('b', null, `Note ${a.grade}`),
      a.proposed_points != null ? h('span', null, ' · vorgeschlagen: ', pointsLine(a.proposed_points)) : null),
    dupBox,
    a.proof_in_person ? h('p', { class: 'info' }, '🗣️ Nachweis wird persönlich gezeigt.') : null,
    a.proof_seen_note ? h('p', { class: 'ok small' }, '✔ ', a.proof_seen_note) : null,
    photoStrip(photos, { onDelete: deletePhoto(reload) }),
    h('div', { class: 'row wrap end' },
      action('Persönlich eingesehen', async () => {
        const n = await promptDialog('Nachweis persönlich eingesehen', { label: 'Notiz (optional)', value: 'Original persönlich eingesehen', min: 0,
          onSubmit: (t) => call('achievement_proof_seen', { p_id: a.id, p_note: t }) });
        if (n === null) return;
        reload();
      }, 'btn ghost small'),
      action('Rückfrage', async () => {
        const m = await promptDialog('Rückfrage stellen', { label: 'Was soll ergänzt werden?', ok: 'Senden',
          onSubmit: (t) => call('review_achievement', { p_id: a.id, p_action: 'query', p_message: t }) });
        if (!m) return;
        toast('Rückfrage gesendet'); reload();
      }, 'btn secondary'),
      action('Ablehnen', async () => {
        const m = await promptDialog('Ablehnen', { label: 'Kurze Erklärung für euer Kind', ok: 'Ablehnen',
          onSubmit: (t) => call('review_achievement', { p_id: a.id, p_action: 'rejected', p_message: t }) });
        if (!m) return;
        toast('Abgelehnt'); reload();
      }, 'btn ghost'),
      action('✅ Freigeben …', async () => {
        const dups = await call('achievement_duplicates', { p_id: a.id });
        const approvedDup = dups.some((d) => d.status === 'approved');
        const r = await modal((close) => {
          const pts = h('input', { type: 'number', min: 0, step: 50, value: 0 });
          const reason = h('textarea', { rows: 2, placeholder: 'Begründung' });
          const ack = h('input', { type: 'checkbox' });
          return h('div', null, h('h3', null, 'Leistung freigeben'),
            a.ungraded ? h('div', null, h('p', null, 'Unbenotet: individuelle Belohnung festlegen (0 ist möglich).'), field('Punkte', pts), field('Begründung (Pflicht)', reason))
              : h('p', null, `${achievementTitle(a)}, Note ${a.grade}: `, pointsLine(a.proposed_points ?? 0),
                h('br'), h('small', { class: 'muted' }, 'Gilt die aktuelle Regel mehr, wird der höhere Wert gutgeschrieben.')),
            approvedDup ? h('label', { class: 'check warn' }, ack, ' Eine gleiche Leistung wurde bereits freigegeben. Ich habe geprüft, dass es sich um eine andere handelt.') : null,
            h('div', { class: 'row end' }, h('button', { class: 'btn ghost', onclick: () => close() }, 'Abbrechen'),
              action('Freigeben', async () => {
                if (a.ungraded && reasonMissing(reason)) return;
                if (a.ungraded && !(Number.isInteger(+pts.value) && +pts.value >= 0)) { pts.focus(); throw new Error('Bitte ganze Punkte eingeben (0 oder mehr).'); }
                close(await call('approve_achievement', { p_id: a.id, p_points: a.ungraded ? +pts.value : null, p_reason: a.ungraded ? reason.value.trim() : null, p_ack_duplicate: ack.checked }));
              }, 'btn primary')));
        });
        if (!r) return;
        toast(`Freigegeben – ${fmtPoints(r.points_awarded)} Punkte`, 'ok'); reload();
      }, 'btn primary')));
}

// ---------------------------------------------------------------------------
// Auszahlungen
// ---------------------------------------------------------------------------
export async function parentPayouts(view) {
  const [list, wishes, rewards] = await Promise.all([
    rows(sb.from('payout_requests').select('*').order('requested_at', { ascending: false }).limit(100)),
    rows(sb.from('reward_redemptions').select('*').order('requested_at', { ascending: false }).limit(100)),
    rows(sb.from('rewards').select('*').order('sort').order('cost_points')),
  ]);
  const open = list.filter((r) => r.status === 'requested');
  const openW = wishes.filter((w) => w.status === 'requested');
  const reload = () => parentPayouts(view);
  const rule = state.rule;
  const ppm = rule.time_points_per_block / (rule.time_block_seconds / 60);   // Punkte je Lernminute
  const history = [
    ...list.filter((r) => r.status !== 'requested').map((r) => ({ at: r.decided_at ?? r.requested_at, child: r.child_id, text: `💶 Taschengeld ${fmtPoints(r.points)} P. (${euro(r.points, fam().points_per_euro)})`, status: r.status, note: r.note })),
    ...wishes.filter((w) => w.status !== 'requested').map((w) => ({ at: w.decided_at ?? w.requested_at, child: w.child_id, text: `${w.emoji} ${w.title} (${fmtPoints(w.points)} P.)`, status: w.status, note: w.note })),
  ].sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 100);

  view.replaceChildren(
    h('h1', null, 'Wünsche & Auszahlungen'),
    h('p', { class: 'muted' }, 'Ablauf: Kind wünscht sich etwas → Punkte sind reserviert → ihr gebt es ihm → hier bestätigen. Erst dann werden die Punkte abgebucht.', fam().payout_enabled === false ? ' Taschengeld ist ausgeschaltet (⚙️ Mehr → 💶 Taschengeld).' : ''),
    !open.length && !openW.length ? empty('Keine offenen Wünsche.') : null,
    openW.map((w) => h('section', { class: 'card' },
      h('div', { class: 'row between' }, h('b', null, plain(`${w.emoji} ${memberName(w.child_id)}: ${w.title}`)), h('small', { class: 'muted' }, fmtDateTime(w.requested_at))),
      h('p', { class: 'muted small' }, `${fmtPoints(w.points)} Punkte${w.minutes ? ` · ${w.minutes} min Bildschirmzeit` : ''}`),
      h('div', { class: 'row end wrap' },
        action('Noch nicht', async () => {
          const m = await promptDialog('Wunsch ablehnen', { label: 'Kurze Erklärung (z. B. „Heute nicht, gern am Wochenende“) – die Punkte werden wieder frei', ok: 'Ablehnen',
            onSubmit: (t) => call('reward_decide', { p_id: w.id, p_action: 'rejected', p_note: t }) });
          if (!m) return;
          reload();
        }, 'btn ghost'),
        action('🎉 Erhalten', async () => {
          await call('reward_decide', { p_id: w.id, p_action: 'given', p_note: null }); toast('Eingelöst', 'ok'); reload();
        }, 'btn primary')))),
    open.map((r) => h('section', { class: 'card' },
      h('div', { class: 'row between' }, h('b', null, `💶 ${memberName(r.child_id)}: ${fmtPoints(r.points)} Punkte Taschengeld`), h('small', { class: 'muted' }, fmtDateTime(r.requested_at))),
      h('p', { class: 'info' }, `Umgerechnet: ${euro(r.points, fam().points_per_euro)} auszahlen (${fmtPoints(fam().points_per_euro)} Punkte = 1 €)`),
      h('div', { class: 'row end wrap' },
        action('Ablehnen', async () => {
          const m = await promptDialog('Anfrage ablehnen', { label: 'Kurze Erklärung (Punkte werden wieder frei)', ok: 'Ablehnen',
            onSubmit: (t) => call('payout_decide', { p_id: r.id, p_action: 'rejected', p_note: t }) });
          if (!m) return;
          reload();
        }, 'btn ghost'),
        action('💶 Ausgezahlt', async () => {
          if (!(await confirmDialog(`Bestätigen, dass ${euro(r.points, fam().points_per_euro)} (${fmtPoints(r.points)} Punkte) an ${memberName(r.child_id)} ausgezahlt wurden? Die Punkte werden einmalig abgebucht.`, { ok: 'Ausgezahlt' }))) return;
          await call('payout_decide', { p_id: r.id, p_action: 'paid', p_note: null }); toast('Auszahlung gebucht', 'ok'); reload();
        }, 'btn primary')))),
    h('section', { class: 'card' },
      h('h2', null, '🎁 Belohnungs-Shop'),
      h('p', { class: 'muted small' }, `Ihr legt fest, was es gibt und wie viele Punkte es kostet. Zur Orientierung: ${rule.time_points_per_block} Punkte = ${Math.round(rule.time_block_seconds / 60)} min Lernen.`),
      rewards.length ? h('div', { class: 'list' }, rewards.map((r) => h('div', { class: `item ${r.active ? '' : 'muted'}` },
        h('div', { class: 'grow' }, h('b', null, plain(`${r.emoji} ${r.title}`)), h('div', { class: 'muted small' },
          `${fmtPoints(r.cost_points)} Punkte ≈ ${Math.round(r.cost_points / ppm)} min Lernen${r.active ? '' : ' · ausgeblendet'}`)),
        h('button', { class: 'mini', onclick: () => editReward(r, rule, reload) }, 'Bearbeiten'))))
        : action('Vorschläge übernehmen (Handyzeit, Süßes, Filmabend …)', async () => { await call('seed_default_rewards'); reload(); }, 'btn secondary'),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => editReward(null, rule, reload) }, '+ Neue Belohnung'))),
    history.length ? h('h2', null, 'Verlauf') : null,
    h('div', { class: 'list' }, history.map((x) => h('div', { class: 'item' },
      h('div', { class: 'grow' }, h('b', null, plain(`${memberName(x.child)}: ${x.text}`)), h('div', { class: 'muted small' }, fmtDateTime(x.at), x.note ? ` · ${x.note}` : '')),
      statusBadge(x.status)))));
}

/** Taschengeld ein/aus und Umrechnung Punkte → Euro (nur Eltern sehen Euro, und nur beim Auszahlen). */
function payoutSettingsCard() {
  const f = fam();
  if (!isPlus()) {
    return h('section', { class: 'card' }, h('h2', null, '💶 Taschengeld ', plusBadge()),
      h('p', { class: 'muted small' }, 'Punkte werden im Belohnungs-Shop eingelöst. Mit Plus kann das Kind sie zusätzlich als Taschengeld anfragen – mit eurer eigenen Umrechnung.'),
      h('button', { class: 'btn secondary', onclick: () => plusDialog('Taschengeld-Auszahlungen gibt es mit Plus.') }, 'Mit Plus freischalten'));
  }
  const on = h('input', { type: 'checkbox', checked: f.payout_enabled !== false });
  const ppe = h('input', { type: 'number', min: 1, step: 1, value: f.points_per_euro ?? 100 });
  const min = h('input', { type: 'number', min: 1, step: 1, value: f.payout_min });
  const step = h('input', { type: 'number', min: 1, step: 1, value: f.payout_step });
  const info = h('p', { class: 'info small' });
  const box = h('div');
  box.append(field('Wie viele Punkte sind 1 €?', ppe), field('Ab wie vielen Punkten?', min), field('In Schritten von (Punkte)', step), info);
  const upd = () => {
    box.classList.toggle('hidden', !on.checked);
    info.textContent = `Beispiel: ${fmtPoints(+min.value)} Punkte = ${euro(+min.value, +ppe.value)}. Das Kind sieht nur Punkte.`;
  };
  for (const el of [on, ppe, min]) el.addEventListener('input', upd);
  upd();
  return h('section', { class: 'card' }, h('h2', null, '💶 Taschengeld'),
    h('p', { class: 'muted small' }, 'Punkte können im Belohnungs-Shop eingelöst werden. Wenn ihr möchtet, kann das Kind sie zusätzlich als Taschengeld anfragen – in der App bleibt es bei Punkten, ihr rechnet erst beim Auszahlen um.'),
    h('label', { class: 'check' }, on, ' Taschengeld-Auszahlung erlauben'),
    box,
    action('Speichern', async () => {
      for (const el of [ppe, min, step]) if (on.checked && !(+el.value >= 1)) { el.focus(); throw new Error('Bitte überall eine Zahl ab 1 eintragen.'); }
      const who = await call('set_payout_settings', { p_enabled: on.checked, p_points_per_euro: Math.round(+ppe.value) || 100, p_min: Math.round(+min.value) || 1, p_step: Math.round(+step.value) || 1 });
      state.family = who.family; applyPlus(who); toast('Gespeichert', 'ok');
    }, 'btn primary'));
}

/** Belohnung anlegen/bearbeiten. Bei Bildschirmzeit rechnet der Dialog „X min Lernen = Y min Handyzeit“ in Punkte um. */
async function editReward(r, rule, reload) {
  const ppm = rule.time_points_per_block / (rule.time_block_seconds / 60);
  const res = await modal((close) => {
    const emoji = h('input', { value: r?.emoji ?? '📱', maxlength: 8, style: { width: '5rem', textAlign: 'center', fontSize: '1.4rem' } });
    const title = h('input', { value: r?.title ?? '', maxlength: 60, placeholder: 'z. B. 15 min Handyzeit' });
    const kind = select([['screen', '📱 Bildschirmzeit'], ['treat', '🍫 Süßes / Leckerei'], ['activity', '🎬 Erlebnis / Ausnahme'], ['other', '🎁 Sonstiges']], r?.kind ?? 'screen');
    const screenMin = h('input', { type: 'number', min: 1, max: 600, value: r?.minutes ?? 15 });
    const learnMin = h('input', { type: 'number', min: 1, max: 6000, value: Math.max(1, Math.round((r?.cost_points ?? 25) / ppm)) });
    const cost = h('input', { type: 'number', min: 1, step: 1, value: r?.cost_points ?? 25 });
    const active = h('input', { type: 'checkbox', checked: r?.active ?? true });
    const info = h('p', { class: 'info small' });
    const screenBox = h('div', null, field('Wie viele Minuten Bildschirmzeit?', screenMin));
    const upd = (from) => {
      if (from === 'learn') cost.value = Math.max(1, Math.round(+learnMin.value * ppm));
      if (from === 'cost') learnMin.value = Math.max(1, Math.round(+cost.value / ppm));
      screenBox.classList.toggle('hidden', kind.value !== 'screen');
      info.textContent = kind.value === 'screen'
        ? `Für ${learnMin.value} min Lernen gibt es ${screenMin.value} min Bildschirmzeit (${cost.value} Punkte).`
        : `Kostet ${cost.value} Punkte – das sind etwa ${learnMin.value} min Lernen.`;
      if (kind.value === 'screen' && !r && (!title.value || /min (Handy|Bildschirm)zeit$/.test(title.value))) title.value = `${screenMin.value} min Handyzeit`;
    };
    learnMin.addEventListener('input', () => upd('learn'));
    cost.addEventListener('input', () => upd('cost'));
    screenMin.addEventListener('input', () => upd());
    kind.addEventListener('change', () => upd());
    upd();
    return h('div', null, h('h3', null, r ? 'Belohnung bearbeiten' : 'Neue Belohnung'),
      h('div', { class: 'row' }, field('Symbol', emoji), field('Name', title)),
      field('Art', kind), screenBox,
      field('Dafür lernen (Minuten)', learnMin, 'Rechnet automatisch in Punkte um – oder trag die Punkte direkt ein.'),
      field('Punkte', cost), info,
      h('label', { class: 'check' }, active, ' Im Shop anzeigen'),
      h('div', { class: 'row end' },
        r ? h('button', { class: 'btn danger', onclick: () => close({ del: true }) }, 'Löschen') : null,
        h('button', { class: 'btn ghost', onclick: () => close() }, 'Abbrechen'),
        action('Speichern', async () => {
          if (!title.value.trim()) { title.focus(); throw new Error('Bitte einen Namen angeben.'); }
          if (!(Math.round(+cost.value) >= 1)) { cost.focus(); throw new Error('Bitte Punkte ab 1 eintragen.'); }
          await call('upsert_reward', { p_id: r?.id ?? null, p_title: title.value.trim(), p_emoji: emoji.value, p_kind: kind.value,
            p_minutes: kind.value === 'screen' ? Math.round(+screenMin.value) : null, p_cost: Math.round(+cost.value), p_active: active.checked, p_sort: r?.sort ?? null });
          close({ saved: true });
        }, 'btn primary')));
  });
  if (!res) return;
  try {
    if (res.del) {
      if (!(await confirmDialog(`„${r.title}“ löschen? Offene Wünsche bleiben erhalten.`, { ok: 'Löschen', danger: true }))) return;
      await call('delete_reward', { p_id: r.id });
    } else toast('Gespeichert', 'ok');
    reload();
  } catch (e) { showError(e); }
}

// ---------------------------------------------------------------------------
// Buchungen, Bonus, Nachtragen, Export
// ---------------------------------------------------------------------------
export async function parentLedger(view) {
  if (needChild(view)) return;
  const child = selectedChild();
  const [ov, ledger] = await Promise.all([
    call('child_overview', { p_child: child }),
    rows(sb.from('ledger').select('*').eq('child_id', child).order('id', { ascending: false }).limit(500)),
  ]);
  const reversed = new Map();
  for (const l of ledger) if (l.reverses) reversed.set(l.reverses, (reversed.get(l.reverses) ?? 0) + l.points);
  const reload = () => parentLedger(view);

  const bonus = async () => {
    const bonusId = crypto.randomUUID();   // eine Kennung je Dialog: ein zweiter Versuch bucht nicht doppelt
    const r = await modal((close) => {
      const pts = h('input', { type: 'number', min: 1, step: 1, value: 100 });
      const reason = h('textarea', { rows: 2, placeholder: 'z. B. Großer Fortschritt beim Lesen' });
      return h('div', null, h('h3', null, '🎁 Bonus vergeben'), field('Punkte', pts, `Zum Vergleich: ${state.rule.time_points_per_block} Punkte = ${Math.round(state.rule.time_block_seconds / 60)} min Lernen`), field('Begründung (Pflicht)', reason),
        h('div', { class: 'row end' }, h('button', { class: 'btn ghost', onclick: () => close() }, 'Abbrechen'),
          action('Gutschreiben', async () => {
            if (!(Number.isInteger(+pts.value) && +pts.value >= 1)) { pts.focus(); throw new Error('Bitte ganze Punkte ab 1 eingeben.'); }
            if (reasonMissing(reason)) return;
            await call('grant_bonus', { p_id: bonusId, p_child: child, p_points: +pts.value, p_reason: reason.value.trim() });
            close(true);
          }, 'btn primary')));
    });
    if (!r) return;
    toast('Bonus gutgeschrieben', 'ok');
    reload();
  };
  const manual = async () => {
    const plan = await rows(sb.from('exams').select('*').eq('child_id', child).order('exam_date'));
    const manualId = crypto.randomUUID();
    const r = await modal((close) => {
      const subj = select(state.subjects.map((s) => [s.id, s.name]), state.subjects[0]?.id);
      const goal = h('input', { maxlength: 120, placeholder: 'Thema' });
      const date = h('input', { type: 'date', value: todayISO(), max: todayISO() });
      const min = h('input', { type: 'number', min: 1, max: 1440, value: 20 });
      const exam = select([['', '– kein Termin –'], ...plan.map((e) => [e.id, `${examLabel(e, subjectById(e.subject_id))} ${fmtDate(e.exam_date, { year: false })}`])], '');
      const reason = h('textarea', { rows: 2, placeholder: 'z. B. Timer vergessen, gemeinsam gelernt' });
      return h('div', null, h('h3', null, 'Lerneinheit nachtragen'), h('p', { class: 'muted small' }, 'Wird als „manuell nachgetragen“ gekennzeichnet und sofort bestätigt.'),
        field('Fach', subj), field('Thema', goal), field('Lerntag', date), field('Aktive Minuten', min), field('Termin', exam), field('Grund (Pflicht)', reason),
        h('div', { class: 'row end' }, h('button', { class: 'btn ghost', onclick: () => close() }, 'Abbrechen'),
          action('Nachtragen', async () => {
            if (!date.value) { date.focus(); throw new Error('Bitte den Lerntag wählen.'); }
            if (!(+min.value >= 1 && +min.value <= 1440)) { min.focus(); throw new Error('Bitte 1 bis 1.440 Minuten eingeben.'); }
            if (reasonMissing(reason)) return;
            await call('parent_add_session', { p_id: manualId, p_child: child, p_subject: subj.value, p_goal: goal.value || 'Nachgetragen', p_learn_date: date.value,
              p_seconds: Math.round(+min.value * 60), p_reason: reason.value.trim(), p_exam: exam.value || null });
            close(true);
          }, 'btn primary')));
    });
    if (!r) return;
    toast('Nachgetragen', 'ok');
    reload();
  };
  const exportLedger = () => downloadCsv(`blitzchecker-buchungen-${todayISO()}.csv`,
    ['Nr', 'Datum', 'Art', 'Punkte', 'Saldo danach', 'Lernzeit (s)', 'Begründung', 'Berichtigt Nr'],
    [...ledger].reverse().map((l) => [l.id, fmtDateTime(l.created_at), LEDGER_LABEL[l.kind], l.points, l.balance_after, l.seconds ?? '', l.reason ?? '', l.reverses ?? '']));
  const exportSessions = async () => {
    const ss = await rows(sb.from('sessions').select('*').eq('child_id', child).neq('status', 'discarded').order('learn_date'));
    downloadCsv(`blitzchecker-lernverlauf-${todayISO()}.csv`,
      ['Lerntag', 'Fach', 'Thema', 'Status', 'Gemessen (min)', 'Bestätigt (min)', 'Punkte', 'Hinweise', 'Was gelernt', 'Ohne Foto'],
      ss.map((s) => [s.learn_date, subjectById(s.subject_id)?.name, s.goal, STATUS_LABEL[s.status], s.measured_seconds != null ? (s.measured_seconds / 60).toFixed(1).replace('.', ',') : '',
        s.confirmed_seconds != null ? (s.confirmed_seconds / 60).toFixed(1).replace('.', ',') : '', s.points_awarded ?? '', s.flags.map((f) => FLAG_LABEL[f]).join(', '), s.note ?? '', s.no_photo ? s.no_photo_desc : '']));
  };

  view.replaceChildren(
    h('h1', null, 'Buchungen'), childPicker(reload),
    h('section', { class: 'card' }, h('div', { class: 'stats' },
      h('div', null, h('small', null, 'Guthaben (Punkte)'), h('b', null, fmtPoints(ov.balance))),
      h('div', null, h('small', null, 'davon reserviert'), h('b', null, fmtPoints(ov.reserved))),
      h('div', null, h('small', null, 'Level'), h('b', null, ov.level)),
      h('div', null, h('small', null, 'Restzeit'), h('b', null, duration(ov.bank_seconds))))),
    h('div', { class: 'row wrap' },
      h('button', { class: 'btn primary', onclick: bonus }, '🎁 Bonus'),
      h('button', { class: 'btn secondary', onclick: manual }, '➕ Lernzeit nachtragen'),
      action('🏆 Note nachtragen', async () => { if (await addGradeDialog(child)) reload(); }, 'btn secondary'),
      h('button', { class: 'btn ghost', onclick: () => requirePlus('Der CSV-Export gehört zu Plus.') && exportLedger() }, '⬇ Buchungsjournal (CSV)', isPlus() ? null : plusBadge()),
      h('button', { class: 'btn ghost', onclick: () => requirePlus('Der CSV-Export gehört zu Plus.') && exportSessions().catch(showError) }, '⬇ Lernverlauf (CSV)', isPlus() ? null : plusBadge())),
    h('div', { class: 'list' }, ledger.map((l) => h('div', { class: 'item' },
      h('div', { class: 'grow' }, h('b', null, `#${l.id} ${LEDGER_LABEL[l.kind]}`), h('div', { class: 'muted small' }, fmtDateTime(l.created_at), l.reason ? ` · ${l.reason}` : '', l.reverses ? ` · berichtigt #${l.reverses}` : '')),
      h('div', { class: 'right' }, h('b', null, `${l.points > 0 ? '+' : ''}${fmtPoints(l.points)}`), h('small', { class: 'muted' }, `Saldo ${fmtPoints(l.balance_after)}`),
        l.kind !== 'correction' && !(reversed.get(l.id) && (l.points + reversed.get(l.id) === 0)) ? h('button', { class: 'mini', onclick: async () => {
          const reverseId = crypto.randomUUID();
          const r = await modal((close) => {
            const pts = h('input', { type: 'number', min: 1, max: Math.abs(l.points), value: Math.abs(l.points + (reversed.get(l.id) ?? 0)) });
            const reason = h('textarea', { rows: 2, placeholder: 'z. B. Versehentlich doppelt gebucht' });
            return h('div', null, h('h3', null, `Gegenbuchung zu #${l.id}`), h('p', { class: 'muted small' }, 'Für versehentliche Buchungen. Die ursprüngliche Buchung bleibt sichtbar. Keine Strafabzüge.'),
              ['payout', 'reward'].includes(l.kind) ? h('p', null, 'Die irrtümlich gebuchte Auszahlung/Belohnung wird vollständig zurückgegeben.') : field('Punkte zurücknehmen', pts),
              field('Begründung (Pflicht)', reason),
              h('div', { class: 'row end' }, h('button', { class: 'btn ghost', onclick: () => close() }, 'Abbrechen'),
                action('Gegenbuchen', async () => {
                  const whole = ['payout', 'reward'].includes(l.kind);
                  if (!whole && !(Number.isInteger(+pts.value) && +pts.value >= 1)) { pts.focus(); throw new Error('Bitte ganze Punkte ab 1 eingeben.'); }
                  if (reasonMissing(reason)) return;
                  await call('reverse_ledger', { p_id: reverseId, p_entry: l.id, p_points: whole ? null : +pts.value, p_reason: reason.value.trim() });
                  close(true);
                }, 'btn danger')));
          });
          if (!r) return;
          toast('Gegenbuchung gebucht', 'ok');
          reload();
        } }, 'Gegenbuchung') : null)))),
    photoManager(child),
  );
}

/** Alle gespeicherten Nachweisfotos eines Kindes, damit Eltern einzelne jederzeit löschen können. */
function photoManager(child) {
  const body = h('div');
  const load = async () => {
    const photos = await rows(sb.from('photos').select('*').eq('child_id', child).is('deleted_at', null).order('created_at', { ascending: false }).limit(60));
    if (!photos.length) { body.replaceChildren(empty('Keine Nachweisfotos gespeichert.')); return; }
    const sids = [...new Set(photos.map((p) => p.session_id).filter(Boolean))], aids = [...new Set(photos.map((p) => p.achievement_id).filter(Boolean))];
    const [ss, as] = await Promise.all([
      sids.length ? rows(sb.from('sessions').select('id,goal,learn_date,subject_id').in('id', sids)) : [],
      aids.length ? rows(sb.from('achievements').select('id,title,kind,achieved_on,subject_id').in('id', aids)) : [],
    ]);
    const groups = new Map();
    for (const p of photos) {
      const key = p.session_id ?? p.achievement_id;
      if (!groups.has(key)) {
        const s = ss.find((x) => x.id === p.session_id), a = as.find((x) => x.id === p.achievement_id);
        groups.set(key, { photos: [], head: s ? [subjectChip(s.subject_id), ' ', h('b', null, s.goal), h('span', { class: 'muted small' }, ` · Lerneinheit vom ${fmtDate(s.learn_date)}`)]
          : a ? [subjectChip(a.subject_id), ' ', h('b', null, achievementTitle(a)), h('span', { class: 'muted small' }, ` · Leistung vom ${fmtDate(a.achieved_on)}`)] : ['Nachweis'] });
      }
      groups.get(key).photos.push(p);
    }
    body.replaceChildren([...groups.values()].map((g) => h('div', { class: 'photo-group' }, h('div', null, g.head), photoStrip(g.photos, { compareHint: false, onDelete: deletePhoto(() => load().catch(showError)) }))),
      photos.length === 60 ? h('p', { class: 'muted small' }, 'Angezeigt werden die 60 neuesten Fotos.') : null);
  };
  const det = h('details', { class: 'card photo-admin' }, h('summary', null, '📷 Nachweisfotos verwalten'),
    h('p', { class: 'muted small' }, 'Hier könnt ihr einzelne Fotos endgültig löschen. Punkte und Freigaben bleiben unverändert.'), body);
  det.addEventListener('toggle', () => { if (det.open) { body.replaceChildren(h('p', { class: 'muted small' }, 'Lädt …')); load().catch(showError); } });
  return det;
}

// ---------------------------------------------------------------------------
// Termine
// ---------------------------------------------------------------------------
function editExamDialog(e, child) {
  return modal((close) => {
    const subj = select(state.subjects.map((s) => [s.id, `${s.code} – ${s.name}`]), e?.subject_id ?? state.subjects[0]?.id);
    const kind = select(Object.entries(KIND_LABEL), e?.kind ?? 'test');
    const title = h('input', { value: e?.title ?? '', maxlength: 80, placeholder: 'z. B. Schularbeit 2' });
    const date = h('input', { type: 'date', value: e?.exam_date ?? todayISO() });
    const time = h('input', { type: 'time', value: e?.exam_time?.slice(0, 5) ?? '' });
    const topics = h('textarea', { rows: 3, maxlength: 2000, placeholder: 'Lernstoff (optional)' }, e?.topics ?? '');
    const lead = h('input', { type: 'number', min: 1, max: 60, value: e?.lead_days ?? '', placeholder: `Standard: ${fam().default_lead_days}` });
    const status = select([['planned', 'Geplant'], ['cancelled', 'Abgesagt']], e?.status ?? 'planned');
    const source = h('input', { value: 'Manuell (Eltern)', maxlength: 80 });
    return h('div', null, h('h3', null, e ? 'Termin bearbeiten' : 'Neuer Termin'),
      field('Fach', subj), field('Leistungsart', kind), field('Titel', title), field('Datum (Prüfung/Abgabe)', date), field('Uhrzeit (optional)', time),
      field('Lernstoff', topics), field('Vorlauf in Tagen', lead, 'Leer = Familienstandard. Bei Verschiebung werden nur künftige Vorschläge neu geplant.'),
      field('Status', status), field('Quelle der Änderung', source),
      h('div', { class: 'row end' }, h('button', { class: 'btn ghost', onclick: () => close(null) }, 'Abbrechen'),
        action('Speichern', async () => {
          if (!date.value) { date.focus(); throw new Error('Bitte ein Datum wählen.'); }
          if (lead.value && !(+lead.value >= 1 && +lead.value <= 60)) { lead.focus(); throw new Error('Vorlauf: bitte 1 bis 60 Tage eintragen (oder leer lassen).'); }
          // Erst nach der Antwort des Servers schließen: bei einem Fehler bleiben die Eingaben erhalten
          close(await call('upsert_exam', { p_id: e?.id ?? null, p_child: e?.child_id ?? child, p_subject: subj.value, p_kind: kind.value, p_title: title.value || KIND_LABEL[kind.value],
            p_exam_date: date.value, p_exam_time: time.value || null, p_topics: topics.value, p_lead_days: lead.value ? Math.round(+lead.value) : null, p_status: status.value, p_source: source.value }));
        }, 'btn primary')));
  }).then((r) => r ?? null);
}

export async function parentCalendar(view) {
  if (needChild(view)) return;
  const child = selectedChild();
  const inner = h('div');
  view.replaceChildren(h('div', { class: 'row between' }, h('h1', null, 'Termine'),
    action(['+ Neuer Termin', isPlus() ? null : plusBadge()], async () => { if (!requirePlus('Den Lernplan mit Prüfungsterminen gibt es mit Plus: Blitzchecker plant die Vorbereitung automatisch und erinnert rechtzeitig.')) return; const e = await editExamDialog(null, child); if (e) { toast('Gespeichert', 'ok'); go(`#/termin/${e.id}`); } }, 'btn primary')),
  childPicker(() => parentCalendar(view)), inner);
  await calendarView(inner, { parent: true, childId: child });
}

export async function parentExam(view, params) {
  await examPage(view, params, { parent: true, onPhotoDelete: deletePhoto(() => parentExam(view, params).catch(showError)),
    onGrade: async (e) => { if (await addGradeDialog(e.child_id, e)) parentExam(view, params); },
    onEdit: async (e) => {
      if (!requirePlus('Den Lernplan mit Prüfungsterminen gibt es mit Plus.')) return;
      try { if (await editExamDialog(e)) parentExam(view, params); } catch (err) { showError(err); }
    } });
  const back = h('a', { class: 'link', href: '#/termine' }, '← Alle Termine');
  view.prepend(back);
}

// ---------------------------------------------------------------------------
// Übersicht
// ---------------------------------------------------------------------------
export async function parentOverview(view) {
  if (needChild(view)) return;
  const q = query();
  const now = todayISO(serverNow());
  let y = +(q.get('y') ?? now.slice(0, 4)), m = +(q.get('m') ?? now.slice(5, 7));
  // Unsinnige Angaben in der Adresse (z. B. Monat 13) → aktueller Monat
  if (!(Number.isInteger(y) && y >= 2020 && y <= 2100 && Number.isInteger(m) && m >= 1 && m <= 12)) { y = +now.slice(0, 4); m = +now.slice(5, 7); }
  const prev = m === 1 ? [y - 1, 12] : [y, m - 1], next = m === 12 ? [y + 1, 1] : [y, m + 1];
  const child = selectedChild();
  if (!isPlus()) {
    view.replaceChildren(h('h1', null, 'Übersicht'), h('section', { class: 'card plus-teaser' },
      h('h2', null, '📊 Monatsübersicht ', plusBadge()),
      h('p', null, 'Lernzeit je Tag, Vorbereitung je Prüfung, verdiente und eingelöste Punkte pro Monat – auf einen Blick für jedes Kind.'),
      h('button', { class: 'btn primary', onclick: () => plusDialog('Die Monatsübersicht gehört zu Plus.') }, 'Plus ansehen')));
    return;
  }
  const from = `${y}-${String(m).padStart(2, '0')}-01`;
  const to = addDays(`${next[0]}-${String(next[1]).padStart(2, '0')}-01`, -1);
  const [mo, days, exams, sess] = await Promise.all([
    call('monthly_overview', { p_year: y, p_month: m }),
    call('learning_by_day', { p_child: child, p_from: from, p_to: to }),
    rows(sb.from('exams').select('*').eq('child_id', child).order('exam_date')),
    rows(sb.from('sessions').select('exam_id,status,confirmed_seconds,measured_seconds').eq('child_id', child).not('exam_id', 'is', null)),
  ]);
  const max = Math.max(1200, ...days.map((d) => d.confirmed_seconds + d.pending_seconds));
  const prepOf = (id) => sess.filter((s) => s.exam_id === id).reduce((acc, s) => {
    if (s.status === 'approved') acc.ok += s.confirmed_seconds ?? 0;
    else if (['submitted', 'draft', 'query'].includes(s.status)) acc.pend += s.measured_seconds ?? 0;
    return acc;
  }, { ok: 0, pend: 0 });
  view.replaceChildren(
    h('h1', null, 'Übersicht'), childPicker(() => parentOverview(view)),
    h('div', { class: 'row between' },
      h('a', { class: 'btn ghost small', href: `#/uebersicht?y=${prev[0]}&m=${prev[1]}` }, '‹'),
      h('h2', null, `${monthName(m)} ${y}`),
      h('a', { class: 'btn ghost small', href: `#/uebersicht?y=${next[0]}&m=${next[1]}` }, '›')),
    h('p', { class: 'muted small' }, `Zeitraum: ${fmtDate(mo.period_from)} – ${fmtDate(mo.period_to)}. „Reserviert“ und „offene Punkte“ sind Stichtagswerte vom ${fmtDateTime(mo.as_of)}.`),
    ...mo.children.map((c) => h('section', { class: 'card' }, h('h3', null, c.name), h('div', { class: 'stats' },
      h('div', null, h('small', null, 'Neu verdient (Monat)'), h('b', null, fmtPoints(c.earned_points)), h('small', null, 'Punkte')),
      fam().payout_enabled || c.paid_cents ? h('div', null, h('small', null, 'Taschengeld (Monat)'), h('b', null, fmtPoints(c.paid_cents)), h('small', null, `Punkte = ${euro(c.paid_cents, fam().points_per_euro)}`)) : null,
      h('div', null, h('small', null, 'Bestätigte Lernzeit (Monat)'), h('b', null, duration(c.confirmed_seconds))),
      h('div', null, h('small', null, 'Reserviert (jetzt)'), h('b', null, fmtPoints(c.reserved_now))),
      h('div', null, h('small', null, 'Offene Punkte (jetzt)'), h('b', null, fmtPoints(c.open_obligation_now)), fam().payout_enabled ? h('small', null, `als Taschengeld max. ${euro(c.open_obligation_now, fam().points_per_euro)}`) : null)))),
    h('section', { class: 'card' }, h('h3', null, 'Lernzeit je Tag'),
      days.length ? h('div', { class: 'month-bars' }, days.map((d) => h('div', { class: 'mb', title: `${fmtDate(d.day)}: ${duration(d.confirmed_seconds)} bestätigt, ${duration(d.pending_seconds)} ungeprüft` },
        h('div', { class: 'wbar' }, h('i', { class: 'ok', style: { height: `${(d.confirmed_seconds / max) * 100}%` } }), h('i', { class: 'pend', style: { height: `${(d.pending_seconds / max) * 100}%` } })),
        h('small', null, d.day.slice(8))))) : empty('Keine Lernzeit in diesem Monat.')),
    h('section', { class: 'card' }, h('h3', null, 'Vorbereitung je Prüfung'),
      h('div', { class: 'list' }, exams.map((e) => {
        const p = prepOf(e.id);
        return h('a', { class: 'item', href: `#/termin/${e.id}` }, subjectChip(e.subject_id),
          h('div', { class: 'grow' }, h('b', null, examLabel(e, subjectById(e.subject_id))), h('div', { class: 'muted small' }, fmtDate(e.exam_date))),
          h('div', { class: 'right' }, h('b', null, duration(p.ok)), p.pend ? h('small', { class: 'muted' }, `+ ${duration(p.pend)} ungeprüft`) : null));
      }))),
  );
}

// ---------------------------------------------------------------------------
// Verwaltung
// ---------------------------------------------------------------------------
export async function parentAdmin(view, { onLogout }) {
  await loadBase();
  const reload = () => parentAdmin(view, { onLogout });
  const rule = state.rule;
  const f = fam();

  const addChild = async () => {
    if (children().length >= 1 && !requirePlus('Weitere Kinder gibt es mit Plus – jedes mit eigenem Konto, eigenen Punkten und eigenem Stormi.')) return;
    const r = await modal((close) => {
      const name = h('input', { maxlength: 40, placeholder: 'Vorname' });
      const user = h('input', { maxlength: 24, placeholder: 'z. B. max', autocapitalize: 'none', autocomplete: 'off' });
      const pw = h('input', { type: 'text', minlength: 8, placeholder: 'mind. 8 Zeichen', autocomplete: 'new-password' });
      return h('div', null, h('h3', null, 'Kinderkonto anlegen'),
        h('p', { class: 'muted small' }, 'Keine E-Mail nötig. Das Kind meldet sich mit Benutzername und Passwort an.'),
        field('Name', name), field('Benutzername', user, 'Nur Kleinbuchstaben, Ziffern, Punkt, Bindestrich.'), field('Passwort', pw),
        h('div', { class: 'row end' }, h('button', { class: 'btn ghost', onclick: () => close() }, 'Abbrechen'),
          action('Anlegen', async () => {
            const username = user.value.trim().toLowerCase();
            if (!name.value.trim()) { name.focus(); throw new Error('Bitte einen Namen angeben.'); }
            if (!/^[a-z0-9._-]{3,24}$/.test(username)) { user.focus(); throw new Error('Benutzername: 3–24 Zeichen, nur a–z, 0–9, Punkt, Bindestrich, Unterstrich.'); }
            const problem = passwordProblem(pw.value);
            if (problem) { pw.focus(); throw new Error(problem); }
            // Erst nach der Antwort des Servers schließen: ist z. B. der Benutzername vergeben, bleiben die Eingaben erhalten
            await adminAction({ action: 'create_child', display_name: name.value.trim(), username, password: pw.value });
            close({ username });
          }, 'btn primary')));
    });
    if (!r) return;
    toast(`Kinderkonto „${r.username}“ angelegt`, 'ok');
    try { const who = await call('whoami'); state.family = who.family; applyPlus(who); } catch (e) { showError(e); }
    reload();
  };
  const resetPw = async (k) => {
    const pw = await promptDialog(`Neues Passwort für ${k.display_name}`, { label: 'Neues Passwort (mind. 8 Zeichen)', multiline: false, min: 1, ok: 'Setzen', check: passwordProblem,
      onSubmit: (v) => adminAction({ action: 'reset_child_password', child_id: k.user_id, password: v }) });
    if (pw) toast('Passwort geändert', 'ok');
  };
  const addParent = async () => {
    if (!requirePlus('Einen zweiten Elternteil gibt es mit Plus.')) return;
    const r = await modal((close) => {
      const name = h('input', { maxlength: 40 }); const email = h('input', { type: 'email' }); const pw = h('input', { type: 'text', minlength: 8 });
      return h('div', null, h('h3', null, 'Weiteren Elternteil hinzufügen'), field('Name', name), field('E-Mail', email),
        field('Startpasswort', pw, 'Mind. 8 Zeichen. Nach der ersten Anmeldung unter ⚙️ Mehr → „Mein Passwort ändern“ durch ein eigenes ersetzen.'),
        h('div', { class: 'row end' }, h('button', { class: 'btn ghost', onclick: () => close() }, 'Abbrechen'),
          action('Hinzufügen', async () => {
            if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.value.trim())) { email.focus(); throw new Error('Bitte eine gültige E-Mail-Adresse angeben.'); }
            const problem = passwordProblem(pw.value);
            if (problem) { pw.focus(); throw new Error(problem); }
            await adminAction({ action: 'create_parent', display_name: name.value.trim(), email: email.value.trim(), password: pw.value });
            close(true);
          }, 'btn primary')));
    });
    if (!r) return;
    toast('Elternteil hinzugefügt', 'ok'); reload();
  };
  const changePw = () => modal((close) => {
    const cur = h('input', { type: 'password', autocomplete: 'current-password' });
    const pw = h('input', { type: 'password', autocomplete: 'new-password', minlength: 8 });
    const pw2 = h('input', { type: 'password', autocomplete: 'new-password', minlength: 8 });
    return h('form', { onsubmit: (e) => e.preventDefault() }, h('h3', null, 'Mein Passwort ändern'),
      field('Aktuelles Passwort', cur), field('Neues Passwort (mind. 8 Zeichen)', pw), field('Neues Passwort wiederholen', pw2),
      h('div', { class: 'row end' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => close() }, 'Abbrechen'),
        action('Speichern', async () => {
          if (!cur.value) { cur.focus(); throw new Error('Bitte das aktuelle Passwort eingeben.'); }
          const problem = passwordProblem(pw.value);
          if (problem) { pw.focus(); throw new Error(problem); }
          if (pw.value !== pw2.value) { pw2.focus(); throw new Error('Die beiden neuen Passwörter stimmen nicht überein.'); }
          if (pw.value === cur.value) { pw.focus(); throw new Error('Das neue Passwort muss sich vom bisherigen unterscheiden.'); }
          const email = (await sb.auth.getSession()).data.session?.user?.email;
          if (!email) throw new Error('Sitzung abgelaufen. Bitte neu anmelden.');
          // aktuelles Passwort prüfen (meldet zugleich frisch an), erst dann ändern
          const chk = await sb.auth.signInWithPassword({ email, password: cur.value });
          if (chk.error) { cur.focus(); throw new Error(/invalid/i.test(chk.error.message) ? 'Das aktuelle Passwort stimmt nicht.' : authMessage(chk.error)); }
          const upd = await sb.auth.updateUser({ password: pw.value });
          if (upd.error) throw new Error(authMessage(upd.error, 'Das Passwort konnte nicht geändert werden. Bitte später erneut versuchen.'));
          toast('Passwort geändert', 'ok'); close(true);
        }, 'btn primary', { type: 'submit' })));
  });
  const editSubject = async (s) => {
    const r = await modal((close) => {
      const code = h('input', { value: s?.code ?? '', maxlength: 12 }); const name = h('input', { value: s?.name ?? '', maxlength: 60 });
      const color = h('input', { type: 'color', value: s?.color ?? '#5b6cff' }); const arch = h('input', { type: 'checkbox', checked: s?.archived ?? false });
      return h('div', null, h('h3', null, s ? 'Fach bearbeiten' : 'Neues Fach'), field('Kürzel', code), field('Name', name), field('Farbe', color),
        h('label', { class: 'check' }, arch, ' archiviert (nicht mehr zur Auswahl)'),
        h('div', { class: 'row end' }, h('button', { class: 'btn ghost', onclick: () => close() }, 'Abbrechen'),
          action('Speichern', async () => {
            const c = code.value.trim(), n = name.value.trim();
            if (!c) { code.focus(); throw new Error('Bitte ein Kürzel angeben (z. B. „M“).'); }
            if (!n) { name.focus(); throw new Error('Bitte einen Namen angeben.'); }
            if (state.subjects.some((x) => x.id !== s?.id && x.code.toLowerCase() === c.toLowerCase())) { code.focus(); throw new Error(`Das Kürzel „${c}“ gibt es schon.`); }
            await call('upsert_subject', { p_id: s?.id ?? null, p_code: c, p_name: n, p_color: color.value, p_archived: arch.checked });
            close(true);
          }, 'btn primary')));
    });
    if (!r) return;
    toast('Gespeichert', 'ok');
    reload();
  };

  // Regeln
  const gradeHint = () => modal((close) => h('div', null, h('h3', null, 'Punkte für Noten – ja oder nein?'),
    h('p', null, 'Viele Pädagogen, Familienberater und Kindertherapeuten raten davon ab, Noten zu belohnen:'),
    h('ul', null,
      h('li', null, 'Kinder lernen dann eher für die Belohnung als aus eigenem Interesse.'),
      h('li', null, 'Der Druck steigt, und das Selbstwertgefühl hängt stärker an Ergebnissen.'),
      h('li', null, 'Kinder, die sich anstrengen und trotzdem keine gute Note schaffen, fühlen sich benachteiligt.')),
    h('p', null, 'Empfohlen wird stattdessen, den Einsatz zu belohnen – genau das tun die Punkte für Lernzeit. Andere Fachleute halten maßvolle Belohnungen für Noten durchaus für sinnvoll.'),
    h('p', null, h('b', null, 'Ihr entscheidet: '), 'Tragt überall 0 ein, dann gibt es für Noten keine Punkte. Eingereichte Leistungen bleiben trotzdem sichtbar.'),
    h('div', { class: 'row end' }, h('button', { class: 'btn primary', onclick: () => close() }, 'Verstanden'))));
  const ppb = h('input', { type: 'number', min: 1, value: rule.time_points_per_block });
  const blk = h('input', { type: 'number', min: 1, value: Math.round(rule.time_block_seconds / 60) });
  // Notenpunkte: Eingaben für alle 6 Noten bleiben erhalten, sichtbar sind Note 1 bis maxGrade (3–6)
  let maxGrade = Math.min(6, Math.max(3, rule.max_grade ?? 3));
  const gradeInputs = {};
  for (const k of Object.keys(KIND_LABEL)) for (let i = 0; i < 6; i++) {
    gradeInputs[`${k}${i}`] = h('input', { type: 'number', min: 0, step: 50, value: rule.grade_points[k]?.[i] ?? 0, class: 'num', 'aria-label': `${KIND_LABEL[k]}, Note ${i + 1}` });
  }
  // je Leistungsart eine Zeile mit Feldern „Note 1 … Note n“; bricht auf schmalen Geräten um
  const gradeTable = h('div', { class: 'grade-grid' });
  const gradeCtl = h('div', { class: 'row wrap grade-ctl' });
  const renderGrades = () => {
    gradeTable.replaceChildren(...Object.keys(KIND_LABEL).map((k) => h('div', { class: 'grade-kind' },
      h('div', { class: 'grade-kind-name' }, KIND_LABEL[k]),
      h('div', { class: 'grade-cells' }, ...Array.from({ length: maxGrade }, (_, i) =>
        h('label', { class: 'grade-cell' }, h('small', null, `Note ${i + 1}`), gradeInputs[`${k}${i}`]))))));
    gradeCtl.replaceChildren(
      maxGrade < 6 ? h('button', { type: 'button', class: 'btn ghost small', onclick: () => { maxGrade++; renderGrades(); } }, `+ Note ${maxGrade + 1}`) : null,
      maxGrade > 3 ? h('button', { type: 'button', class: 'btn ghost small', onclick: () => { maxGrade--; renderGrades(); } }, `− Note ${maxGrade} entfernen`) : null,
      h('span', { class: 'muted small' }, maxGrade < 6 ? 'Auch für Note 4, 5 oder 6 Punkte vergeben – damit niemand ausgeschlossen ist.' : 'Alle Noten 1–6 sind wählbar.'));
  };
  renderGrades();
  const lead = h('input', { type: 'number', min: 1, max: 60, value: f.default_lead_days });
  const longMin = h('input', { type: 'number', min: 30, value: Math.round(f.long_session_seconds / 60) });
  const pauseMin = h('input', { type: 'number', min: 5, max: 120, value: f.pause_hint_minutes });

  view.replaceChildren(
    h('h1', null, 'Verwaltung'),
    plusCard(),
    h('section', { class: 'card' }, h('h2', null, 'Kinder'),
      h('div', { class: 'list' }, children().map((k) => h('div', { class: 'item' }, h('div', { class: 'grow' }, h('b', null, k.display_name), h('div', { class: 'muted small' }, `Benutzername: ${k.username}`)),
        h('button', { class: 'btn ghost small', onclick: () => resetPw(k) }, 'Passwort ändern')))),
      h('button', { class: 'btn primary', onclick: addChild }, '+ Kinderkonto anlegen', children().length >= 1 && !isPlus() ? plusBadge() : null),
      h('p', { class: 'muted small' }, isPlus() ? 'Prüfungstermine tragt ihr unter 📅 Termine ein.' : 'Ein Kind ist in der Gratis-Version enthalten. Geschwister und den Lernplan gibt es mit Plus.')),
    h('section', { class: 'card' }, h('h2', null, 'Eltern'),
      h('div', { class: 'list' }, state.members.filter((m) => m.role === 'parent').map((p) => h('div', { class: 'item' },
        h('div', { class: 'grow' }, h('b', null, p.display_name), p.user_id === state.me.user_id ? h('div', { class: 'muted small' }, 'gerade angemeldet') : null),
        p.user_id === state.me.user_id ? h('button', { class: 'btn ghost small', onclick: changePw }, 'Mein Passwort ändern') : null))),
      h('button', { class: 'btn ghost', onclick: addParent }, '+ Elternteil hinzufügen', isPlus() ? null : plusBadge())),
    h('section', { class: 'card' }, h('h2', null, 'Fächer'),
      h('div', { class: 'chips' }, state.subjects.map((s) => h('button', { class: `subj ${s.archived ? 'archived' : ''}`, style: { '--c': s.color }, onclick: () => editSubject(s) }, h('b', null, s.code), h('small', null, s.name)))),
      h('button', { class: 'btn ghost', onclick: () => editSubject(null) }, '+ Fach')),
    h('section', { class: 'card' }, h('h2', null, `Belohnungsregeln (Version ${rule.version})`),
      h('p', { class: 'muted small' }, 'Änderungen gelten für künftige Einträge. Bereits zugesagte und gutgeschriebene Belohnungen sowie gesammelte Restzeit werden nie schlechter bewertet. Es gibt keine Obergrenze.'),
      h('div', { class: 'row wrap' }, field('Punkte', ppb), h('span', { class: 'lbl' }, 'je'), field('Minuten Lernzeit', blk)),
      h('div', { class: 'row grade-head' }, h('h3', null, 'Punkte für Noten'),
        h('button', { class: 'info-btn', type: 'button', 'aria-label': 'Hinweis zu Punkten für Noten', title: 'Hinweis zu Punkten für Noten', onclick: gradeHint }, 'i')),
      gradeTable, gradeCtl,
      action('Neue Regelversion speichern', async () => {
        const gp = Object.fromEntries(Object.keys(KIND_LABEL).map((k) => [k, [0, 1, 2, 3, 4, 5].map((i) => Math.max(0, Math.round(+gradeInputs[`${k}${i}`].value) || 0))]));
        if (!(Math.round(+ppb.value) >= 1)) { ppb.focus(); throw new Error('Bitte Punkte ab 1 eintragen.'); }
        if (!(Math.round(+blk.value) >= 1)) { blk.focus(); throw new Error('Bitte Minuten ab 1 eintragen.'); }
        if (!(await confirmDialog('Neue Regelversion für künftige Einträge speichern?'))) return;
        await call('set_reward_rules', { p_points_per_block: Math.round(+ppb.value), p_block_minutes: Math.round(+blk.value), p_grade_points: gp, p_max_grade: maxGrade });
        toast('Regeln gespeichert', 'ok'); reload();
      }, 'btn primary')),
    h('section', { class: 'card' }, h('h2', null, 'Einstellungen'),
      field('Standard-Lernvorlauf (Tage)', lead), field('Hinweis „lange Einheit“ ab Minuten', longMin, 'Nur ein Prüfhinweis – nichts wird gekürzt oder gestoppt.'),
      field('Pausenvorschlag nach Minuten', pauseMin),
      action('Speichern', async () => {
        const int = (el) => (el.value.trim() !== '' && Number.isInteger(+el.value) ? +el.value : NaN);
        if (!(int(lead) >= 1 && int(lead) <= 60)) { lead.focus(); throw new Error('Standard-Lernvorlauf: bitte 1 bis 60 Tage eintragen.'); }
        if (!(int(longMin) >= 30 && int(longMin) <= 1440)) { longMin.focus(); throw new Error('Hinweis „lange Einheit“: bitte 30 bis 1.440 Minuten eintragen.'); }
        if (!(int(pauseMin) >= 5 && int(pauseMin) <= 120)) { pauseMin.focus(); throw new Error('Pausenvorschlag: bitte 5 bis 120 Minuten eintragen.'); }
        const who = await call('update_family_settings', { p_default_lead_days: int(lead), p_long_session_minutes: int(longMin), p_pause_hint_minutes: int(pauseMin) });
        state.family = who.family; applyPlus(who); toast('Gespeichert', 'ok');
      }, 'btn primary')),
    h('section', { class: 'card' }, h('h2', null, 'Erinnerungen'),
      h('p', null, 'Hinweise zum Lernbeginn, zu den Lernaufgaben des Tages und am Tag vor der Prüfung erscheinen beim Öffnen der App auf der Startseite des Kindes.'),
      h('p', { class: 'muted small' }, 'Zusätzlich kann das Kind in seinem Konto (💰 Konto → 🔔 Mitteilungen) Push-Erinnerungen zu einer Wunschuhrzeit einschalten – auf iPhone/iPad nur in der installierten App.')),
    h('section', { class: 'card' }, h('h2', null, 'Regeln für das Kind'), ruleExplanation(rule)),
    payoutSettingsCard(),
    pushCard(),
    h('button', { class: 'btn ghost', onclick: () => startTour('parent', { force: true }) }, '🧭 Anleitung für Eltern ansehen'),
    installHelp(),
    h('button', { class: 'btn danger', onclick: onLogout }, 'Abmelden'),
  );
}
