# Eigene Icons im Blitzchecker-Stil – Prompts

Ziel: Die System-Emojis (🏠 📅 🏆 🎁 …) durch eigene Icons ersetzen, die zu Stormi passen.
Jedes Icon einzeln erzeugen, immer mit demselben **Stil-Prompt** + dem **Motiv** aus der Liste.

## Ablauf

1. Neuen Chat in ChatGPT (Bildgenerierung) öffnen, als Erstes ein Bild von Stormi hochladen
   (z. B. `website/src/img/stormi/stormi-happy.svg` als Screenshot) und schreiben:
   „Das ist unser Maskottchen Stormi. Alle folgenden Icons sollen exakt in diesem Zeichenstil sein.“
2. Zuerst den **Stil-Test** (3×3-Raster) erzeugen. Passt der Stil, für jedes Icon den Stil-Prompt +
   Motiv schicken – immer im selben Chat, damit der Stil gleich bleibt.
3. Dateien als PNG mit transparentem Hintergrund speichern, Dateiname wie in der Liste
   (z. B. `ico-home.png`), alle in einen Ordner legen. Ich verkleinere, optimiere und baue sie ein
   (mit Emoji als Rückfall, falls ein Bild fehlt).

## Stil-Prompt (immer voranstellen)

```
Flat vector sticker icon for a German kids' learning app called "Blitzchecker".
Style exactly like the mascot Stormi: bold dark navy outline (#091125), thick and even
(about 6 % of the icon width), rounded line ends and corners, simple chunky shapes,
flat colour fills with at most one small soft highlight, no gradients, no texture,
no text, no letters or numbers, no drop shadow, no background shape.
Palette only: petrol #097D97, dark petrol #075F73, sunny yellow #FFB51B, cream #FFF0D8,
light petrol #E2F2F5, slate blue-grey #90A9BA, coral red #C54E2C, green #16A34A, white.
Where it fits naturally, add a small yellow lightning-bolt accent (brand detail) – but
not on every icon. Friendly and playful, but clean and readable at 24 px.
Single object, centered, filling about 85 % of a square canvas,
transparent background, 1024×1024 PNG.
Subject:
```

## Stil-Test

```
[Stil-Prompt] A 3×3 grid of nine separate icons with equal spacing on a transparent
background: a house, a calendar, a trophy, a gift box, a coin pouch, a stopwatch,
a flame, a bell, a camera.
```

## Liste der Icons

### Priorität 1 – Navigationsleiste (sieht man ständig)

| Datei | ersetzt | Motiv (hinter „Subject:“ einfügen) |
|---|---|---|
| `ico-home.png` | 🏠 Start | a small cosy house with a petrol roof, yellow door and a round window |
| `ico-calendar.png` | 📅 Termine | a desk calendar page with petrol top bar, two rings, a few cream squares and one square marked with a yellow lightning bolt |
| `ico-books.png` | 📚 Verlauf | a small stack of three school books in petrol, yellow and coral, slightly tilted |
| `ico-trophy.png` | 🏆 Leistungen | a yellow trophy cup with two handles on a petrol base, tiny lightning bolt engraved |
| `ico-gift.png` | 🎁 Shop / Wünsche | a gift box in petrol with a yellow ribbon and big bow |
| `ico-pouch.png` | 💰 Konto | a round cream coin pouch tied with a petrol string, a yellow coin with a lightning bolt peeking out (no € or $ sign) |
| `ico-check.png` | ✅ Prüfen (Eltern) | a rounded green square badge with a thick white check mark |
| `ico-ledger.png` | 📒 Buchungen | an open notebook with cream pages and a petrol cover, three short lines and a yellow bookmark ribbon |
| `ico-chart.png` | 📊 Übersicht | a small bar chart with three rounded bars in petrol, yellow and green on a cream card |
| `ico-gear.png` | ⚙️ Mehr | a chunky petrol gear with a cream centre |

### Priorität 2 – Lernen, Punkte, Status

| Datei | ersetzt | Motiv |
|---|---|---|
| `ico-stopwatch.png` | ⏱️ Timer | a round stopwatch with petrol case, cream face, yellow button and one hand |
| `ico-flame.png` | 🔥 Lernserie | a friendly flame in yellow and coral with a petrol outline glow, no face |
| `ico-bell.png` | 🔔 Mitteilungen | a yellow bell with a petrol clapper and two small motion lines |
| `ico-camera.png` | 📷 Foto aufnehmen | a compact camera in petrol with a cream lens ring and a yellow flash |
| `ico-picture.png` | 🖼️ Bild auswählen | a picture frame showing a simple petrol hill and a yellow sun |
| `ico-send.png` | 📤 Zur Freigabe senden | a petrol tray with a yellow arrow pointing up out of it |
| `ico-hourglass.png` | ⏳ wartet auf Freigabe | an hourglass with petrol frame and yellow sand |
| `ico-party.png` | 🎉 Freigabe / Feiern | a party popper cone in petrol with yellow, coral and green confetti bursting out |
| `ico-target.png` | 🎯 Ziel | a round target with petrol and cream rings and a yellow dart in the centre |
| `ico-lock.png` | 🔒 gesperrt / Plus | a chunky yellow padlock with a petrol shackle |
| `ico-speech.png` | 💬 Rückfrage / Nachricht | a cream speech bubble with petrol outline and three petrol dots |
| `ico-medal.png` | 🏅 Abzeichen | a round yellow medal with a lightning bolt on a petrol ribbon |
| `ico-money.png` | 💶 Taschengeld | a cream banknote with a petrol border and a yellow coin in front (no currency symbol) |
| `ico-phone.png` | 📱 Handyzeit | a smartphone in petrol with a cream screen showing a small yellow play triangle |
| `ico-bolt.png` | ⚡ Plus | a single bold yellow lightning bolt |
| `ico-wave.png` | 👋 Begrüßung (Einführung, „Hi! Ich bin Stormi“) | a friendly waving hand in cream with petrol cuff and three small yellow motion lines |
| `ico-play.png` | ▶️ Lernzeit starten (Einführung) | a round yellow button with a chunky petrol play triangle |
| `ico-info.png` | ℹ️ So funktionieren die Belohnungen | a round light-petrol badge with a bold petrol lowercase-i shape (as a symbol, not text) |
| `ico-parents.png` | 👨‍👩‍👧 Zweiter Elternteil (Plus) | two simple adult silhouettes and one small child silhouette in petrol, yellow and cream, no face details |

### Priorität 3 – seltener

| Datei | ersetzt | Motiv |
|---|---|---|
| `ico-pencil.png` | ✏️ bearbeiten | a yellow pencil with petrol tip end and coral eraser, diagonal |
| `ico-trash.png` | 🗑 löschen | a petrol trash can with lid |
| `ico-pin.png` | 📌 Lernstoff | a coral push pin |
| `ico-memo.png` | 📝 Notiz | a cream note sheet with petrol lines and a small yellow pencil |
| `ico-rocket.png` | 🚀 Los geht's | a petrol rocket with yellow window and coral flame |
| `ico-compass.png` | 🧭 Anleitung | a round compass with petrol case and yellow needle |
| `ico-bulb.png` | 💡 Tipp | a yellow light bulb with petrol base and a tiny lightning bolt filament |
| `ico-cup.png` | ☕ Pause | a petrol mug with cream drink and two steam lines |
| `ico-pause.png` | ⏸ Pause-Taste | two rounded petrol bars inside a yellow circle |
| `ico-stop.png` | ⏹ Stopp-Taste | a rounded petrol square inside a coral circle |
| `ico-chick.png` | 🐣 Anfänger-Level | a small yellow chick hatching from a cream egg |
| `ico-scroll.png` | 📜 Urkunde / Regeln | a rolled cream scroll with a petrol ribbon |
| `ico-family.png` | 👫 mehrere Kinder (Plus) | two simple child silhouettes side by side in petrol and yellow (no faces details) |
| `ico-magnifier.png` | 🔍 Foto-Vergleich | a magnifying glass with petrol handle and light petrol lens |
| `ico-chocolate.png` | 🍫 Süßes (Wunsch) | a chocolate bar partly unwrapped, coral wrapper |
| `ico-clapper.png` | 🎬 Filmabend (Wunsch) | a film clapperboard in petrol with yellow stripes |
| `ico-warning.png` | ⚠️ Hinweis | a yellow rounded triangle with a petrol exclamation mark |
| `ico-thumb.png` | 👍 gut gemacht | a thumbs-up hand in cream with petrol cuff |
| `ico-document.png` | 📄 PDF | a cream document with folded corner and petrol lines |
| `ico-install.png` | 📲 App installieren | a petrol smartphone with a yellow arrow pointing into it |
| `ico-download.png` | ⬇ CSV-Export | a cream document with a petrol arrow pointing down into a tray |
| `ico-logout.png` | ⎋ Abmelden (oben rechts) | a petrol door slightly open with a yellow arrow pointing out |
| `ico-signal.png` | 📡 offline / Verbindung | a small petrol antenna with yellow signal arcs |
| `ico-speaker.png` | 🗣️ Nachweis persönlich zeigen | a cream speech bubble with a small petrol eye symbol inside |

### Priorität 4 – Belohnungs-Shop (Vorschläge zum Auswählen)

Eltern tippen das Symbol einer Belohnung bisher frei als Emoji ein. Mit diesen Bildern bekommt der
Shop eine Auswahl im Blitzchecker-Stil (frei eingetippte Emojis funktionieren weiter).

| Datei | ersetzt | Motiv |
|---|---|---|
| `reward-phone.png` | 📱 Handyzeit | a petrol smartphone with a cream screen and a small yellow clock on it |
| `reward-game.png` | 🎮 Spielzeit / Konsole | a petrol game controller with yellow buttons |
| `reward-film.png` | 🎬 Filmabend | a film clapperboard in petrol with yellow stripes and a small popcorn box |
| `reward-pizza.png` | 🍕 Lieblingsessen | a pizza slice with cream crust, coral sauce and yellow cheese |
| `reward-icecream.png` | 🍦 Eis | an ice-cream cone with cream and coral scoops and a yellow cone |
| `reward-chocolate.png` | 🍫 Süßes | a chocolate bar partly unwrapped, coral wrapper |
| `reward-moon.png` | 🌙 Länger aufbleiben | a yellow crescent moon with two small petrol stars |
| `reward-gift.png` | 🎁 Überraschung | a gift box in coral with a yellow ribbon and bow |
| `reward-trip.png` | (neu) Ausflug | a petrol backpack with a small yellow sun badge |
| `reward-book.png` | (neu) neues Buch / Comic | an open book in petrol with a small yellow lightning bolt on the page |

### Website (blitzchecker.com)

| Datei | ersetzt | Motiv |
|---|---|---|
| `web-noads.png` | 🚫 Keine Werbung | a petrol megaphone crossed out with a coral stroke |
| `web-notracking.png` | 🕵️ Kein Tracking | a petrol eye crossed out with a coral stroke |
| `web-eu.png` | 📍 Server in der EU | a petrol location pin with a ring of small yellow stars |
| `web-child.png` | 👧 Kinderkonto ohne E-Mail | a simple child silhouette in petrol next to a crossed-out cream envelope |
| `web-rules.png` | 📋 Klare Regeln vorab | a petrol clipboard with cream paper and three yellow check marks |
| `web-handshake.png` | 🤝 Keine Ranglisten | two hands shaking, cream and light petrol, petrol cuffs |
| `web-fair.png` | ⚖️ fair | a petrol balance scale with two yellow pans in balance |
| `web-sigh.png` | 😮‍💨 „Hast du schon gelernt?“ | a round cream face with closed eyes blowing out a petrol puff of air |
| `web-monkey.png` | 🙈 Wegschauen | a small petrol monkey covering its eyes, cream face |
| `web-apple.png` | 🍎 iPhone/iPad | a simple red-coral apple with a petrol leaf (generic fruit, not a logo) |
| `web-android.png` | 🤖 Android | a friendly simple petrol robot head with yellow eyes (generic, not a logo) |
| `web-laptop.png` | 💻 PC & Mac | a petrol laptop with a cream screen showing a tiny yellow lightning bolt |

## Hinweise

- **Keine Zahlen, Buchstaben, € oder $** in den Bildern – Text kommt aus der App.
- Wenn ein Icon zu detailreich wird: „simpler, fewer details, thicker outline“ nachschicken.
- **Bleiben Emojis (technisch nicht anders möglich):** Text der Push-Benachrichtigungen (🎉 💬 🏆 …),
  vom Handy angezeigt, und das © im Impressum.
- **Kleine Bedien-Zeichen** (✓ ✕ ✎ ➕ ✔) zeichne ich als schlichte Linien-Icons im selben
  Umriss-Stil direkt im Code – dafür braucht es keine Bilder.
