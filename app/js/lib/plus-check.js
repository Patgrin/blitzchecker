// Sicherheitsnetz fürs Abo: Ist Plus laut Server abgelaufen, könnte auch nur die Meldung (Webhook) über die
// Verlängerung fehlen. Dann fragt die App beim Start selbst nach – kurz nach Ablauf oft, später selten.
const MIN = 60e3, DAY = 864e5;

/**
 * @param {{active?: boolean, forever?: boolean, expires_at?: string|null} | null | undefined} plus  Status aus whoami
 * @param {number} lastCheck  Zeitpunkt der letzten Nachfrage (ms), 0 = noch nie
 * @param {number} now
 */
export function needsPlusCheck(plus, lastCheck, now) {
  if (!plus || plus.active || plus.forever || !plus.expires_at) return false;
  const since = now - Date.parse(plus.expires_at);
  if (!(since >= 0)) return false; // noch nicht abgelaufen und trotzdem inaktiv (z. B. erstattet): kein Fall fürs Netz
  const wait = since < 2 * DAY ? 5 * MIN : DAY;
  return now - lastCheck >= wait || lastCheck > now;
}
