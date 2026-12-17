# Sláinte – Guinness-Tracker für die Freundesrunde

Statische Web-App (PWA) für GitHub Pages. Login, Daten und Fotos laufen über **Supabase** (Gratis-Tarif).

**Funktionen**
- Jede:r hat ein eigenes Konto (E-Mail + Passwort). Beitreten geht nur mit dem **Gruppen-Code**.
- **+1 Guinness** mit einem Tipp, inkl. „Rückgängig“, Nachtragen und Löschen
- **Preis pro Guinness** (Standard 6,30 €, in `config.js` änderbar): Jede:r stellt seinen Preis in der App ein, einzelne Einträge lassen sich unter „Ich“ korrigieren. Die Statistik zeigt Ausgaben, Ø-Preis, Spendierhosen und das teuerste Guinness.
- **Feed** mit Fotos: Jedes gepostete Foto zählt automatisch als **+1 Guinness**. Fotos lassen sich auch an das gerade getrackte Guinness hängen, dann zählt es nicht doppelt. „Sláinte“-Reaktion per Button oder Doppeltipp.
- **Statistik pro Jahr:** Rangliste, Liter, Abende, Monats- und Wochentagsverteilung, Auszeichnungen (Rekordabend, Stammgast, Foto-König:in …) und eine Hochrechnung
- **Push-Benachrichtigungen:** neue Terminvorschläge, fixierte Termine, Erinnerung 3 h vorher, Nachfrage bei fehlender Stimme nach 24 h, „… ist gerade im Pub“ (1× pro Abend & Pub) und optional neue Fotos. Unter „Ich“ aktivieren und pro Art an-/abschalten. Am iPhone nur in der installierten App (ab iOS 16.4). Versand über die Supabase Edge Function `push` (`supabase/functions/push`), ausgelöst von Datenbank-Triggern und einem Cron-Job alle 15 Minuten.
- **Termine (eigener Tab):** Guinness-Abende planen wie mit Doodle – Tage vorschlagen, alle stimmen mit ✓ / ? / ✗ ab, der beste Termin ist markiert, wer noch fehlt steht dabei. Der Ersteller fixiert; danach sagen alle zu oder ab. Termin in den Kalender (.ics), per WhatsApp & Co. teilen, rotes Badge bei offenen Abstimmungen, Hinweis auf der Startseite und Live-Updates.
- **Kommentare:** unter jedem Foto, live, mit Push für Fotograf:in und alle, die mitkommentiert haben. Eigene Kommentare löschen; wer das Foto gepostet hat, darf alle darunter löschen.
- **Super-Downvote 💩:** einer pro Person und Tag (Reset um Mitternacht), nicht für eigene Fotos. Stempel auf dem Foto, Push an die Fotograf:in, zurücknehmen möglich; Auszeichnung „Schandfleck“ in der Statistik.
- **Split the G:** Jedes Foto lässt sich mit 1–5 ★ bewerten – von den anderen, eigene Fotos kann man nicht bewerten. Statistik mit bestem Split des Jahres und G-Rangliste, eigene Folie im Jahresrückblick.
- **Pub-Standorte & Karte:** Neue Pubs werden mit dem aktuellen Standort gespeichert (bestehende per „Standort hier setzen“). Die App fragt dann „Bist du im …?“, sobald du in der Nähe bist, und sortiert die Pub-Liste nach Entfernung. Jeder Pub hat eine eigene Seite mit Karte, Stammgästen, Preisen, Split-the-G-Schnitt und Fotos; die Statistik zeigt alle Pubs auf einer Karte (OpenStreetMap).
- **Pubs:** Pub für den Abend wählen oder neu anlegen; der zuletzt dort bezahlte Preis wird übernommen. Statistik mit Stammlokal, Ø-Preis pro Pub und „Teuerster Pub“.
- **Offline-Modus:** +1 und Nachtragen funktionieren ohne Netz (z. B. im Keller-Pub). Einträge werden gemerkt und automatisch gesendet, sobald wieder Verbindung da ist – ohne Doppelungen.
- **Live-Updates:** Was die anderen eintragen, erscheint sofort (Hinweis + aktualisierte Zahlen, neue Fotos im Feed, Sláinte-Zähler live).
- **Jahresrückblick:** Story-Slides mit deinem Guinness-Jahr (Menge, Ausgaben, Platz, Rekordabend, Stammlokal, Guinness-Buddy, Foto des Jahres) und als Bild teilbar. Erscheint ab Mitte Dezember auf der Startseite, jederzeit über die Statistik.
- Ein Abend zählt bis 6 Uhr früh, d. h. das 1-Uhr-Guinness gehört noch zum Freitag.
- Installierbar auf dem Handy („Zum Home-Bildschirm“), startet dann im Vollbild wie eine App

---

## Einrichtung (ca. 15 Minuten)

### 1. Supabase-Projekt
1. Auf [supabase.com](https://supabase.com) ein kostenloses Projekt anlegen (Region z. B. Frankfurt).
2. **SQL Editor** öffnen, den Inhalt von `schema.sql` einfügen und **vorher den Gruppen-Code ändern** (`'SLAINTE-2027'`). Danach *Run*.
3. **Authentication → URL Configuration**
   - *Site URL:* `https://<dein-github-name>.github.io/<repo-name>/`
   - Dieselbe URL auch unter *Redirect URLs* eintragen.
4. Optional: Unter **Authentication → Providers → Email** die Option *Confirm email* ausschalten. Dann ist man nach der Registrierung sofort drin. Der Gruppen-Code schützt trotzdem vor Fremden.

### 2. Konfiguration
In **Project Settings → API** findest du die *Project URL* und den *anon* bzw. *publishable* Key. Beide in `config.js` eintragen, dazu den Gruppennamen.
Der Key darf öffentlich im Repo stehen. Die Daten schützt die Row Level Security aus `schema.sql`.

### 3. GitHub Pages
1. Neues Repo anlegen und alle Dateien in das Hauptverzeichnis legen.
2. **Settings → Pages → Build and deployment:** *Deploy from a branch*, Branch `main`, Ordner `/ (root)`.
3. Nach ca. 1 Minute läuft die App unter `https://<name>.github.io/<repo>/`.

### 4. Freunde einladen
Link und Gruppen-Code weitergeben. Jede:r registriert sich, wählt Namen und Farbe und gibt den Code ein.

**Aufs Handy holen**
- **iPhone (Safari):** Teilen-Button → „Zum Home-Bildschirm“
- **Android (Chrome):** Menü ⋮ → „App installieren“ bzw. „Zum Startbildschirm hinzufügen“

Die App zeigt diesen Hinweis beim ersten Öffnen auch selbst an.

---

## Gut zu wissen
- **Gruppen-Code ändern:** im SQL Editor
  `update app_config set value = 'NEUER-CODE' where key = 'invite_code';`
- **Fotos** werden im Browser auf max. 1600 px verkleinert (ca. 200–400 KB). 1 GB Gratis-Speicher reicht also für einige tausend Fotos.
  Der Bucket ist *public*: Wer die exakte Bild-URL kennt, kann das Bild sehen. Auflisten oder Hochladen können nur Gruppenmitglieder.
- **Supabase-Gratisprojekte** werden nach ca. einer Woche ohne Aktivität pausiert. Im Dashboard lassen sie sich mit einem Klick wieder starten. Bei regelmäßiger Nutzung passiert das nicht.
- **Updates:** Der Service Worker lädt immer zuerst die neue Version aus dem Netz. Nach einem Push genügt ein Neustart der App.
- **Lokal testen:** `python3 -m http.server` im Ordner starten und `http://localhost:8000` unter *Redirect URLs* ergänzen.

## Version
Die aktuelle Version steht in `version.js` (`APP_VERSION`) und wird in der App unter **„Ich“** ganz unten angezeigt. Bei jeder Änderung hochzählen: Die App erkennt dann eine neuere Version auf dem Server und bietet „Neu laden“ an; der Service Worker nutzt die Version als Cache-Namen.

## Dateien
| Datei | Zweck |
|---|---|
| `index.html`, `style.css`, `app.js` | Die App (Vanilla JS, kein Build-Schritt) |
| `config.js` | Supabase-Zugang, Gruppenname, Liter pro Guinness, Standardpreis, Push-Schlüssel (öffentlich) |
| `version.js` | Versionsnummer der App |
| `supabase/functions/push/` | Edge Function für Push-Benachrichtigungen |
| `schema.sql` | Tabellen, Sicherheitsregeln, Foto-Bucket |
| `manifest.json`, `sw.js`, `icons/` | PWA: Installation auf dem Handy |
