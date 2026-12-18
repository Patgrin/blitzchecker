# Blitzchecker – Lern- und Belohnungs-PWA

Installierbare Web-App (iPhone/iPad, Android, PC) ohne App Store. Das Kind erfasst Lernzeit mit Timer,
dokumentiert sie mit Fotos und reicht Schulleistungen ein; die Eltern prüfen, geben Punkte frei und
lösen Wünsche aus dem Belohnungs-Shop ein. Die App zeigt nur Punkte; Taschengeld ist optional und wird
erst beim Auszahlen umgerechnet (Umrechnung je Familie, Standard 100 Punkte = 1 €).

## Aufbau

| Teil | Technik | Ort |
|---|---|---|
| Oberfläche | Vanilla-JS-PWA ohne Build-Schritt (wie „Bildschirmzeit“), Service Worker, IndexedDB | `app/` |
| Hosting | GitHub Pages über GitHub Action (erzeugt `js/config.js` aus Repository-Variablen) | `.github/workflows/pages.yml` |
| Anmeldung, Datenbank, Dateien | Supabase (Auth, Postgres mit Row-Level-Security, privater Storage-Bucket) | `supabase/migrations/` |
| Kontenverwaltung | Supabase Edge Function `family-admin` (Kinderkonto ohne E-Mail, Passwort zurücksetzen, 2. Elternteil) | `supabase/functions/family-admin/` |
| Push-Benachrichtigungen | Postausgang in der Datenbank → pg_net → Edge Function `push-send` (Web Push/VAPID, vorbereitet für APNs); pg_cron für Erinnerungen und Wiederholungen | `supabase/migrations/20261209000001_push.sql`, `supabase/functions/push-send/` |

**Sicherheitsprinzip:** Clients dürfen Tabellen nur *lesen* (RLS: nur eigene Familie, Kinder nur eigene Daten).
Jede Änderung läuft über serverseitige Funktionen (`public.*` RPC, `SECURITY DEFINER`), die Rolle, Familie und
Status prüfen. Interne Buchungsfunktionen liegen im nicht erreichbaren Schema `lh_private`. Fotos liegen im
privaten Bucket `proofs/<familie>/<kind>/…`, Zugriff nur über kurzlebige signierte URLs (1 h); Dateityp und
-größe (max. 6 MB, JPEG/PNG/WebP, bei Leistungen auch PDF) prüft der Server.

**Punkte & Zeit:** Aktive Lernzeit wird aus serverseitig bestätigten Zeitpunkten (Start/Pause/Weiter/Stopp)
berechnet; der Sekundentakt ist nur Anzeige. Bestätigte Sekunden laufen in ein Restzeit-Konto: je volle
1.200 s entstehen 25 Punkte, der Rest bleibt erhalten – ohne Obergrenze. Buchungen stehen im Journal
(`ledger`, ganze Punkte = Cent), Guthaben/Reservierungen werden in derselben Transaktion mit Zeilensperre
geändert; eindeutige Schlüssel verhindern Doppelbuchungen. Regeländerungen sind versioniert und bewerten
Zusagen und Restzeit nie schlechter.

**Belohnungen & Spielspaß:** Neben Taschengeld legen Eltern unter 🎁 Wünsche einen Belohnungs-Shop an
(z. B. „Für 20 min Lernen gibt es 15 min Handyzeit“, Süßes, Filmabend). Einlösen läuft wie eine Auszahlung:
Punkte werden reserviert und erst abgebucht, wenn die Eltern „Erhalten“ bestätigen; das Level sinkt dadurch nicht.
Der Lern-Buddy (Name/Farbe/Ausrüstung wählbar, Freischaltungen über Level, Lernserie und Einheiten) begrüßt das
Kind, gibt Hinweise und feiert Freigaben. Lernserie: Tage mit ≥ 5 min eingereichter Lernzeit; ein Joker pro Woche
überbrückt einen freien Tag. App- und Buddy-Name stehen zentral in `app/js/brand.js`.

## Einrichtung (einmalig)

### 1. Supabase-Projekt
1. Auf https://supabase.com ein kostenloses Projekt anlegen (Region z. B. Frankfurt).
2. **Authentication → Sign In / Providers → Email**: aktiviert lassen. „Confirm email“ kann an bleiben
   (Eltern bestätigen dann ihre Adresse); Kinderkonten werden ohne E-Mail-Versand angelegt.
3. Lokal im Projektordner (Node.js vorhanden):
   ```
   npm install
   npx supabase login
   npx supabase link --project-ref <PROJECT-REF>
   npx supabase db push                       # Tabellen, Regeln, Funktionen, Bucket
   npx supabase functions deploy family-admin --no-verify-jwt
   npx supabase secrets set ALLOWED_ORIGINS=https://blitzchecker.grinity.eu,https://<benutzer>.github.io
   ```
   (`--no-verify-jwt`: die Funktion prüft die Sitzung selbst; `SUPABASE_URL` und der Service-Schlüssel
   stehen Edge Functions automatisch zur Verfügung und gehören nie in den Quellcode.)
4. **Authentication → URL Configuration → Site URL**: die GitHub-Pages-Adresse eintragen.
5. **„Passwort vergessen?“ für Eltern** (E-Mail mit Link) – funktioniert nur mit diesen Einstellungen:
   - **URL Configuration:** *Site URL* = Adresse der App (z. B. `https://blitzchecker.grinity.eu/`). Unter
     *Redirect URLs* jede Adresse eintragen, unter der die App läuft – genau so, wie sie im Browser steht
     (mit Schrägstrich am Ende; eine zweite Adresse wie `https://<benutzer>.github.io/blitzchecker/` zusätzlich).
     Die App schickt ihre eigene Adresse als Rückkehradresse mit; steht sie nicht in der Liste, führt der Link
     zur Site URL.
   - **Eigener Mailversand (SMTP):** *Authentication → Emails → SMTP Settings*. Der eingebaute Versand von
     Supabase ist nur zum Ausprobieren gedacht (wenige Mails pro Stunde, nur an Adressen des eigenen Teams).
     Danach unter *Rate Limits* prüfen, wie viele Mails pro Stunde erlaubt sind.
   - **Mailvorlage „Reset Password“:** Betreff und Text auf Deutsch. Als Link entweder den Standard
     `{{ .ConfirmationURL }}` lassen oder – empfohlen, weil Mail-Scanner den Link dann nicht vorab verbrauchen –
     `{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=recovery`. Die App versteht beide Formen.
   - Fertige Vorlagen liegen in `supabase/templates/` (`passwort.html` für „Reset password“, `bestaetigung.html` für
     „Confirm sign up“) und müssen nach Änderungen von Hand in Supabase eingefügt werden.
   - Der Link gilt so lange wie unter *Email OTP Expiration* eingestellt (Standard: 1 Stunde) und nur einmal.
     Ein abgelaufener oder schon benutzter Link führt zur Anmeldeseite mit einem Hinweis.
   - Kinderkonten haben keine E-Mail-Adresse: Ihr Passwort setzen die Eltern unter **Mehr → Kinder**. Ihr eigenes
     Passwort ändern Eltern unter **Mehr → „Mein Passwort ändern“** (das aktuelle Passwort wird abgefragt).
   - Lokal landen die Mails im Test-Postfach (http://127.0.0.1:54324). `supabase/config.jsonc` erlaubt
     `http://localhost:5173/` als Rückkehradresse (wirkt nach dem nächsten `npm run db:start`).

### 2. GitHub Pages
1. Neues Repository (z. B. `blitzchecker`) anlegen und diesen Ordner pushen.
2. **Settings → Secrets and variables → Actions → Variables**:
   `SUPABASE_URL` (Project Settings → API → URL) und `SUPABASE_PUBLISHABLE_KEY`
   (Publishable/anon key – für Browser bestimmt, kein Geheimnis).
3. **Settings → Pages → Source: GitHub Actions**. Jeder Push auf `main` veröffentlicht die App unter
   `https://<benutzer>.github.io/blitzchecker/`.
4. **Eigene Adresse** `https://blitzchecker.grinity.eu`: beim DNS-Anbieter von grinity.eu einen CNAME-Eintrag
   `blitzchecker` → `<benutzer>.github.io` anlegen, dann **Settings → Pages → Custom domain**
   `blitzchecker.grinity.eu` eintragen und „Enforce HTTPS“ aktivieren. Die github.io-Adresse leitet dann weiter.

### 3. Push-Benachrichtigungen (optional)
1. `npm run push:keys` erzeugt einmalig VAPID-Schlüssel und ein Geheimnis in `.local/push.json`
   (**nie neu erzeugen** – sonst müssen alle Geräte Mitteilungen neu einschalten). Das Skript zeigt die nächsten Befehle.
2. `npx supabase db push` (Tabellen, Trigger, Zeitplan) und `npx supabase functions deploy push-send --no-verify-jwt`.
3. `npx supabase secrets set VAPID_PUBLIC_KEY=… VAPID_PRIVATE_KEY=… PUSH_SECRET=… VAPID_SUBJECT=mailto:<eure Adresse>`
4. Im Supabase SQL-Editor die Adresse der Funktion und das Geheimnis im Vault hinterlegen:
   `select vault.create_secret('https://<PROJECT-REF>.supabase.co/functions/v1/push-send', 'lernheld_push_url');`
   `select vault.create_secret('<PUSH_SECRET>', 'lernheld_push_secret');`
5. GitHub-Variable `VAPID_PUBLIC_KEY` setzen und neu veröffentlichen. Ohne diese Variable blendet die App die Mitteilungs-Einstellungen aus.

Benachrichtigt werden: Eltern bei neuen Lerneinheiten, Leistungen und Auszahlungswünschen; das Kind bei Freigabe,
Rückfrage, Ablehnung, Bonus, Nachtrag und Auszahlung sowie einmal täglich zur Wunschuhrzeit, wenn eine Prüfung morgen
ist, die Vorbereitung beginnt oder Lernaufgaben anstehen. Nie an den Auslöser selbst. Einschalten pro Gerät unter
💰 Konto bzw. ⚙️ Mehr → 🔔 Mitteilungen. iPhone/iPad: nur in der installierten App (Home-Bildschirm), ab iOS 16.4.

### 4. Blitzchecker Plus (Bezahlung)
Freemium: Gratis = 1 Kind, 1 Elternteil, Timer, Nachweise, Punkte, Noten, Shop, Stormi. Plus = weitere Kinder und
Elternteile, Lernplan mit Erinnerungen, Taschengeld, Monatsübersicht/CSV, Foto-Vergleich. Der Server prüft das selbst
(`lh_private.has_plus`, Tabelle `family_plus`); ohne Plus pausieren zusätzliche Konten, gelöscht wird nichts.
Familien, die vor der Migration `20261211000001_plus.sql` existierten, sind dauerhaft Plus (`forever`).

1. **Paddle** (Billing, Sandbox und Live getrennt): Produkt „Blitzchecker Plus“ mit Preisen 4,99 €/Monat und
   39,99 €/Jahr (inkl. USt., 14 Tage Test), Domains `blitzchecker.grinity.eu` und `pay.rev.cat` freigeben,
   Abandoned-Cart-Mails aus, API-Schlüssel (läuft nie ab) mit den Rechten laut RevenueCat-Anleitung.
2. **RevenueCat**: Projekt → Web → Paddle verbinden, Produkte importieren, Entitlement **`plus`** anlegen und
   beide Produkte zuordnen, Offering „default“ mit Paketen `$rc_monthly` und `$rc_annual`.
   Webhook auf `https://<projekt>.supabase.co/functions/v1/billing` mit Authorization-Wert `Bearer <RC_WEBHOOK_AUTH>`.
3. Secrets und Funktionen (vorher immer die Migrationen einspielen, `billing` schreibt in deren Spalten):
   ```
   npx supabase secrets set RC_SECRET_API_KEY=sk_… RC_WEBHOOK_AUTH=<zufällig>
   npx supabase functions deploy billing --no-verify-jwt
   npx supabase functions deploy family-admin --no-verify-jwt
   ```
   Testkäufe (Sandbox) schalten Plus nur frei, wenn `RC_ALLOW_SANDBOX=true` gesetzt ist. Das gehört nur in die lokale
   `.local/functions.env`, nie in die Produktion.
4. GitHub-Variable `REVENUECAT_WEB_KEY` (öffentlicher Schlüssel der Paddle-Verbindung, `pdl_…`) setzen und neu veröffentlichen.
   Ohne Variable zeigt die App „Plus – bald verfügbar“.
5. Familie manuell freischalten: `update family_plus set forever = true where family_id = '…';`
   (bzw. `insert … on conflict`).

**Fehlgeschlagene Zahlung:** Plus bleibt noch 14 Tage aktiv (`GRACE_DAYS` in `functions/billing/status.js`), die App bittet um eine
neue Zahlungsart. Danach pausiert Plus, bis bezahlt ist.

**Erstattungen:** Eine volle Erstattung in Paddle (Transactions → Refund) beendet Plus in der App, das Abo läuft bei
Paddle aber weiter. Deshalb immer zusätzlich das Abo kündigen, sonst wird bei der nächsten Verlängerung wieder abgebucht.

### 5. Registrierung für neue Familien öffnen
Bis zum Start ist sie gesperrt; bestehende Konten melden sich normal an. Zum Öffnen alle drei Stellen ändern:
1. Supabase: **Authentication → „Allow new users to sign up“** einschalten (vorher eigenen Mailversand einrichten).
2. App: GitHub-Variable `REGISTRATION_OPEN` = `true` setzen und den Workflow „Pages“ neu starten.
3. Website: `REGISTRATION_OPEN` in `tools/build-website.mjs` auf `true` stellen, dann `npm run website:deploy`.

### 6. Erste Schritte in der App
1. Seite öffnen → **Neu einrichten** → Eltern-E-Mail + Passwort → Familie benennen.
2. **Mehr → Kinderkonto anlegen** (Name, Benutzername, Passwort). Neue Familien starten ohne Prüfungstermine;
   die nächsten Schularbeiten und Tests unter **📅 Termine** eintragen.
3. Empfohlen: danach in Supabase **Authentication → „Allow new users to sign up“ ausschalten**. Kinder- und
   weitere Elternkonten legt die App über die Edge Function an – das funktioniert weiterhin.
4. Auf dem Gerät des Kindes anmelden („Ich bin das Kind“) und installieren:
   iPhone/iPad: Safari → Teilen → „Zum Home-Bildschirm“; Android: Chrome-Menü → „App installieren“.

### 7. Familie auf Anfrage löschen
Nur auf Anfrage von der E-Mail-Adresse des Elternkontos. Ein laufendes Plus-Abo zuerst kündigen, sonst bricht das Löschen ab.
Umgebung: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `RC_SECRET_API_KEY` (nie einchecken).
```
node tools/familie-loeschen.mjs --email <Adresse>                             # zeigt nur, was gelöscht würde
node tools/familie-loeschen.mjs --email <Adresse> --loeschen <Familien-ID>    # löscht endgültig
node tools/familie-loeschen.mjs --rest <Familien-ID>                          # nach einem Abbruch: Dateien und RevenueCat nachholen
```
Gelöscht werden Datenbank, Konten, Fotodateien und der Kunde bei RevenueCat. Kaufbelege bei Paddle und E-Mails im Postfach bleiben.

## Lokale Entwicklung & Tests

Voraussetzung: Docker Desktop.
```
npm install
npm run db:start            # lokale Supabase-Instanz
npm run push:keys           # einmalig; danach .local/functions.env mit PUSH_SECRET/VAPID_* anlegen
npx supabase functions serve --env-file .local/functions.env   # zweites Terminal: Edge Functions
npm run config:local        # schreibt app/js/config.js für die lokale Instanz
npm run serve               # http://localhost:5173
npm test                    # Unit-Tests (Datum, Punkte, Timer, Planung, Push-Verschlüsselung)
npm run test:server         # Integrationstests gegen die lokale Instanz (Prüffälle 1–15, Push inkl. Ende-zu-Ende)
node tools/demo-seed.mjs    # Testfamilie; Zugänge in .local/demo-accounts.json (nicht eingecheckt)
```

Bei App-Änderungen `VERSION` in `app/sw.js` erhöhen und neue Dateien in `ASSETS` eintragen.
Datenbankänderungen als **neue** Datei in `supabase/migrations/` anlegen und mit `npx supabase db push` ausrollen.
Reihenfolge beim Ausrollen: erst die Migrationen, dann die Edge Functions, zuletzt die App (Push auf `main`).
Neue Migrationen müssen deshalb mit der bisherigen App funktionieren, und die App mit dem bisherigen Server.

## Grenzen dieser Version (bewusst)
- **Erinnerungen** erscheinen beim Öffnen der App und – wenn eingeschaltet – als Push-Nachricht. Die
  Benachrichtigungsberechtigung wird erst beim Tippen auf „Einschalten“ angefragt.
- **Fehlende Noten:** Hinweis in der App bei Kind und Eltern ab 2 Tagen nach dem Termin (bis Tag 30), Push an Tag 2 und
  dann alle 3 Tage (bis Tag 21, nur Plus). Eltern können Noten ohne Foto nachtragen; sie sind sofort freigegeben.
- **Pausenvorschlag** nach 20 min nur bei geöffneter App; der Timer selbst läuft auch bei gesperrtem Display
  korrekt weiter, weil er aus Zeitpunkten rechnet.
- **Offline:** laufende Einheit, Start/Pause/Stopp und Foto-Entwürfe bleiben auf dem Gerät und werden beim
  nächsten Öffnen mit Verbindung übertragen (als „Offline erfasst“ markiert). Einreichen, Freigaben und
  Auszahlungsanfragen brauchen eine Serververbindung.
- Keine Untis-Synchronisation, keine KI-Bewertung, keine Bank-/Zahlungsanbindung, keine Rangliste zwischen Kindern.

## Website (Marketing-Seite)

Statische Website in `website/src/` (Seiten in `website/src/pages/**.html` mit JSON-Kopf `<!--meta {…}-->`), gebaut ohne
Abhängigkeiten nach `website/dist/` (nicht eingecheckt). Stil nach Stormi: Petrol `#097d97`, Blitz-Gelb `#ffb51b`,
Tinte `#091125`, Schrift Fredoka (lokal, OFL).
```
npm run website:build       # baut website/dist (SITE_URL=https://… APP_LINK=https://… CNAME=… optional)
npm run website:serve       # Vorschau auf http://localhost:5180
npm run website:deploy      # baut und lädt per SFTP zu Hetzner hoch (Zugang: .local/hetzner.env, nicht eingecheckt)
npm run website:shots       # echte App-Screenshots + Stormi-SVGs + og.png neu erzeugen (lokale Supabase, npm run serve, Edge Functions)
```
SEO/KI: Canonical-URLs, Open Graph, JSON-LD (Organization, WebSite, SoftwareApplication, FAQPage, Article, BreadcrumbList),
`sitemap.xml` (automatisch), `robots.txt` (KI-Crawler erlaubt), `llms.txt` (Faktenblatt für KI-Assistenten).
Neue Ratgeber-Artikel: Datei unter `website/src/pages/ratgeber/` anlegen und im Ratgeber-Index, Footer und `llms.txt` verlinken.

Hosting: seit 18.12.2026 Hetzner Webhosting S, Ordner `public_html/blitzchecker.com`. DNS bei IONOS: `@` A → 213.133.104.90; `@` AAAA → 2a01:4f8:d0a:27a9::2; `www` CNAME → `blitzchecker.com`. Zertifikat (Let's Encrypt) und HTTPS-Umleitung in konsoleH.
Rückweg: GitHub Pages im Repo `Patgrin/blitzchecker-website` (`node tools/deploy-website.mjs`), `@` A → 185.199.108.153, .109.153, .110.153, .111.153; `@` AAAA → 2606:50c0:8000::153, 8001, 8002, 8003; `www` CNAME → `patgrin.github.io`.

### Umzug zu Hetzner (Website erledigt, App noch auf GitHub Pages)
`tools/deploy-hetzner.mjs` lädt Website und App per SFTP hoch (Webhosting S hat kein SSH/rsync), der Workflow „Hetzner“ macht dasselbe auf GitHub, nur von Hand gestartet. Server-Regeln stehen in `hosting/*.htaccess`.
```
node tools/deploy-hetzner.mjs website                  # zeigt nur, was sich ändern würde
node tools/deploy-hetzner.mjs website --hochladen      # lädt hoch
node tools/deploy-hetzner.mjs website --pruefen <IP>   # prüft den neuen Server schon vor der DNS-Umstellung
```
Zugangsdaten und Ordner stehen im Kopf der Datei. Reihenfolge: hochladen und per IP prüfen, dann bei IONOS nur die A- und AAAA-Einträge (bzw. CNAME) der jeweiligen Adresse ändern, MX und TXT nie. Danach in konsoleH das Let's-Encrypt-Zertifikat anfordern und die HTTPS-Umleitung einschalten. Das Zertifikat lässt sich vorab per TXT-Eintrag `_acme-challenge` ausstellen, dann gibt es keine Lücke.
