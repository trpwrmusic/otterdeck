# Otterdeck

Ein Zuhause für deine Claude-Code-Sitzungen, unter Windows und Linux. Projekte links, Claude und Shells in Tabs, und du siehst auf einen Blick, wo Claude arbeitet, wo es auf dich wartet und wo es fertig ist.

## Installieren

Windows (PowerShell, ohne Adminrechte):

```
irm https://raw.githubusercontent.com/trpwrmusic/otterdeck/master/install.ps1 | iex
```

Linux (läuft als systemd-Benutzerdienst, ohne root):

```
curl -fsSL https://raw.githubusercontent.com/trpwrmusic/otterdeck/master/install.sh | bash
```

Der Installer bringt ein eigenes Node.js mit und legt alles in einen Ordner (`%LOCALAPPDATA%\Programs\Otterdeck` bzw. `~/.local/lib/otterdeck`): `node`, `versions\<version>` und `current` (die Version, die startet). Unter Windows kommen ein Startmenü-Eintrag und der Befehl `otter` dazu. Nochmal ausführen aktualisiert. Beim ersten Start führt eine Einrichtung durch Rolle, Claude Code, deine bisherigen Chats (Claude schlägt Projekte nach Ordner und Thema vor, angelegt wird erst nach deiner Zustimmung), die Ansicht von Code-Änderungen und Zugriff von anderen Geräten.

Optionen als Umgebungsvariablen vor dem Aufruf: `OTTER_VERSION`, `OTTER_INSTALL_DIR`, `OTTER_BUNDLE` (lokales Paket), unter Linux `OTTER_ROLE=server|desktop` (Standard: Server, wenn kein Desktop läuft).

## Starten

- **Startmenü:** „Otterdeck“
- **Terminal:** `otter` öffnet, `otter stop` beendet alles, `otter status`, `otter restart`, `otter background` (nur der Server, ohne Fenster)

### Desktop-App

Seit 0.5.0 bringt jede Version eine eigene Desktop-App mit (`desktop/`, Tauri, unter `versions/<version>/app/`), und `otter` öffnet sie statt eines Browser-Fensters:

- ein eigenes Fenster mit Otterdeck-Symbol in Taskleiste und Dock, Größe und Position bleiben gespeichert
- ein Symbol im Infobereich: Linksklick öffnet das Fenster, der Tooltip zeigt, wie viele Claudes warten, arbeiten oder fertig sind, das Menü beendet das Fenster oder ganz Otterdeck
- Benachrichtigungen des Systems, wenn Claude auf dich wartet und das Fenster nicht vorn ist
- Fenster schließen versteckt es nur, Claude arbeitet weiter; ein zweiter Start holt das offene Fenster nach vorn
- Links nach außen öffnen im Standardbrowser

Die App ist eine dünne Hülle: Sie startet den Server, falls er nicht läuft, und zeigt `http://127.0.0.1:4747`. Spracheingabe am Rechner läuft wie bisher über Claude Codes `/voice`. Unter Linux braucht das Fenster WebKitGTK (`sudo apt install libwebkit2gtk-4.1-0 libayatana-appindicator3-1`), der Installer legt dazu einen Eintrag im App-Menü an. Fehlt WebKitGTK oder steht `"desktopApp": false` in `settings.json` (oder `OTTER_BROWSER=1`), öffnet sich wie früher ein Browser-Fenster.

Selbst bauen: `cd desktop && cargo build --release`, danach nimmt `node bin/pack.mjs` die App ins Paket. Zum Ausprobieren aus dem Checkout: `OTTER_ROOT=<checkout> desktop/target/release/otterdeck`.

### Browser-Fenster

Ohne Desktop-App läuft der Server unsichtbar im Hintergrund auf `http://127.0.0.1:4747`, das Fenster ist ein App-Fenster deines Standardbrowsers, wenn er das kann (Chrome, Edge, Brave, Vivaldi, Chromium), sonst von Edge. Unter Windows bekommt der Startmenü-Eintrag dabei die App-Kennung dieses Fensters (`bin/shortcut-appid.ps1`, z. B. `Chrome.127.0.0.1_/`): So zeigt die Taskleiste das Otterdeck-Symbol, und Anheften heftet Otterdeck an statt den Browser. Die Symbole (`assets/otterdeck.ico` von 16 bis 256 px, `web/public/icon-*.png`) rendert `assets/build-icons.mjs` aus `web/public/icon.svg`, jede Größe für sich. Fenster schließen beendet keine Sitzung; erst `otter stop` beendet alles. Beim nächsten Start setzen die Claude-Tabs ihr Gespräch fort.

## Einstellungen

In der Seitenleiste unter **Einstellungen**, gespeichert in `<Datenordner>/settings.json` (`%APPDATA%\Otterdeck` bzw. `~/.local/share/otterdeck`):

- **Rolle:** Arbeitsplatz (mit Fenster) oder Server (ohne Fenster, über Tailscale geöffnet, Claude meldet sich mit einem langlebigen Token an)
- **Andere Geräte:** Zugang über `tailscale serve`, nur im eigenen Tailnet und nur für das eigene Tailscale-Konto. Fehlt Tailscale beim Start, sucht Otterdeck alle 30 Sekunden danach; nach der Installation geht es ohne Neustart weiter. Unter Linux braucht die Freigabe einmal `sudo tailscale set --operator=$USER`, die Handy-Karte sagt das beim Einschalten
- **Claude Code:** Programm, zusätzliche Startargumente, gemeinsames Gedächtnis aller Projekte
- **Updates:** Version, nach Updates suchen, mit einem Klick aktualisieren
- **Erweitert:** Shell, Antigravity, Tailscale-Socket und -Proxy (Userspace), Datenordner

Umgebungsvariablen gehen weiter vor (`OTTER_SERVER`, `OTTER_PORT`, `OTTER_SERVE_PORT`, `OTTER_TAILSCALE`, `OTTER_TAILSCALE_SOCKET`, `OTTER_TAILNET_PROXY`, `OTTER_CLAUDE`, `OTTER_CLAUDE_ARGS`, `OTTER_SHELL`, `OTTER_AGY`, `OTTER_TASK_DIR`, `OTTER_NO_WINDOW`); die Einstellungsseite zeigt solche Felder als festgelegt. Was erst nach einem Neustart gilt, sagt die Seite selbst.

## Plugins

Plugins sind kleine Web-Apps, die in der Seitenleiste neben „Chats“ und „Einstellungen“ erscheinen. Jedes liegt in einem eigenen Ordner unter `<Datenordner>/plugins/<id>/` (eine Verknüpfung auf einen Ordner woanders geht auch, etwa `mklink /J`). Otterdeck erkennt neue und geänderte Plugins von selbst, ohne Neustart.

```
plugins/mein-plugin/
  plugin.json   { "name": "Mein Plugin", "icon": "graduation-cap", "description": "…", "version": "1.0.0" }
  index.html    die Seite, lädt <script src="/plugin-sdk.js"></script>
  panel.html    optional: Reiter im Seitenbereich jedes Projekts
  server.mjs    optional: export default { async handle(req, ctx) { … } }
```

Zwei optionale Einträge in `plugin.json` hängen ein Plugin tiefer in Otterdeck ein:

- `"panel": { "title": "Aufgaben", "page": "panel.html" }`: ein eigener Reiter im Seitenbereich jedes Projekts, neben „Änderungen“ und „Dateien“. Die Seite bekommt `?project=<id>` und nach einem Suchtreffer `&focus=<…>`.
- `"search": true`: Treffer in der Suche (Strg+K). Otterdeck ruft beim Öffnen der Suche `server.mjs` mit `GET search` auf; die Antwort ist eine Liste von `{ id, title, hint, projectId, focus, url }`. Mit `projectId` öffnet ein Treffer das Projekt mit dem Reiter des Plugins (und `focus`), sonst `url` im Browser.

- `icon` ist ein Name aus [lucide.dev/icons](https://lucide.dev/icons) in Kleinbuchstaben mit Bindestrichen.
- Die Seite läuft in einem Rahmen unter `/plugins/<id>/` und übernimmt Otterdecks Farben und Schrift als CSS-Variablen (`--text`, `--surface`, `--muted`, `--working`, `--positive` …).
- `window.otter` aus `/plugin-sdk.js`:
  - `otter.store.get(key, ersatz)` / `otter.store.set(key, wert)`: JSON-Speicher des Plugins (`<Datenordner>/plugin-data/<id>/`)
  - `otter.server(pfad, { body, method })`: ruft `server.mjs` auf (`/api/plugins/<id>/x/<pfad>`)
  - `otter.claude({ projectId, prompt })` oder `otter.claude({ folder, prompt })`: startet Claude in einem Projekt (ein neuer Ordner wird als Projekt hinzugefügt), zeigt den Tab und gibt `{ projectId, tabId }` zurück
  - `otter.openTab(projectId, tabId)`: zeigt ein Projekt und einen seiner Tabs
  - `otter.toast(text)`, `otter.api(methode, pfad, body)` für Otterdecks eigene Schnittstelle
  - im Seitenbereich zusätzlich `otter.project` (ID des Projekts), `otter.focus` (aus dem Suchtreffer) und `await otter.projectInfo()` (`{ id, name, group, path, folder }`)
- `server.mjs` bekommt `req` (`method`, `path`, `query`, `body`) und `ctx` (`pluginDir`, `dataDir`, `store`, `projects()`, `tab(id)`) und gibt JSON zurück. `ctx.projects()` liefert Otterdecks Projekte als `{ id, name, group, folder, path }`. `ctx.tab(id)` sagt, wie es einem Tab geht: `{ id, projectId, kind, status, title, lastAnswer }` mit Claudes letzter Antwort in voller Länge, oder `null`, wenn der Tab zu ist. So kann ein Plugin ein Ergebnis dorthin zurückmelden, wo die Aufgabe herkam. Ein Fehler mit `status` (z. B. 409) kommt mit dieser Antwort beim Plugin an. Änderungen an `server.mjs` gelten sofort.

Plugins laufen mit denselben Rechten wie Otterdeck selbst. Installiere nur, was du auch als Programm installieren würdest.

## Tafel

Der Eintrag „Tafel“ in der Seitenleiste (oder „Tafel: alle Sitzungen“ in Strg K) zeigt alle Claude- und Antigravity-Sitzungen aller Projekte als Karten in vier Spalten: Wartet auf dich, Arbeitet, Fertig und Bereit. Jede Karte nennt Projekt, Titel, Anbieter und Modell, dazu die offene Frage, den aktuellen Schritt oder den letzten Auftrag. Ein Klick öffnet die Sitzung. Auf schmalen Bildschirmen stehen die Spalten untereinander.

## Mehrere Rechner

Laufen auf mehreren deiner Rechner Otterdecks (PCs, Laptops, Server), finden sie sich im Tailnet von selbst (`server/machines.ts`):

- Gesucht wird alle 5 Minuten unter den Geräten deines eigenen Tailscale-Kontos (Handys ausgenommen), ob dort unter `https://<gerät>` oder `https://<gerät>:4747` ein Otterdeck antwortet (`GET /api/server/info`). Alle 15 Sekunden fragt Otterdeck die gefundenen nach ihrem Stand (`/api/state`); Geräte, die Tailscale als offline meldet, werden nicht gefragt. Damit ein Rechner gefunden wird, muss dort „Zugang über Tailscale“ an sein.
- Oben in der Seitenleiste steht der Rechner, an dem du sitzt; ein Klick öffnet die Liste aller Rechner mit ihrem Stand. Darunter steht, was auf den anderen auf dich wartet. Die Tafel zeigt die Sitzungen jedes Rechners in einem eigenen Abschnitt.
- **Abgeben:** Ein Claude-Tab lässt sich an jeden anderen Rechner abgeben. Code (auch nicht Committetes) und der Chat gehen hinüber, Claude macht dort im Aufgabenordner (`OTTER_TASK_DIR`) weiter, der Tab hier stoppt. „Zurückholen“ bringt die Änderungen und den Chat zurück. Ein Server braucht dafür einmal einen Claude-Schlüssel (`claude setup-token`, gilt ein Jahr); die Rechner-Karte im Seitenbereich richtet ihn ein.
- Gefundene Rechner stehen in `state.json` (`machines`). Einen, der nicht auftaucht, trägst du in der Rechner-Karte mit seiner Adresse ein.

## Apps im Tailnet

Die Seite **Apps** (Seitenleiste, am Handy unten in der Leiste) zeigt die Web-Apps auf deinen Geräten mit einer Live-Vorschau, nach Gerät sortiert. Ein Tipp öffnet die App in Otterdeck, am Computer wahlweise in Desktop- oder Handy-Breite.

- Jedes Otterdeck meldet sein eigenes Gerät (`GET /api/apps/local`): Einträge aus `tailscale serve` (Funnel als „Öffentlich“ markiert), Web-Server, die auf allen Schnittstellen lauschen, und Entwicklungs-Server nur auf diesem Gerät (node, python, php und ähnliche). Programme wie Discord, die nebenbei einen lokalen Server betreiben, bleiben draußen. Otterdeck selbst erscheint nicht.
- Das Otterdeck, das du gerade ansiehst, fragt die Otterdecks auf deinen anderen Geräten (`https://<gerät>` und `https://<gerät>:4747`). Geräte ohne Otterdeck oder mit einer älteren Fassung tauchen nur mit Apps auf, die du über „App hinzufügen“ einträgst.
- Namen, angeheftete und ausgeblendete Apps sowie von Hand eingetragene Adressen liegen in `<Datenordner>/apps.json`.
- „Im Tailnet freigeben“ macht einen lokalen Entwicklungs-Server per `tailscale serve --bg --https=<port>` im Tailnet erreichbar, „Freigabe beenden“ entfernt einen Serve-Eintrag. Beides geht nur auf Geräten mit Otterdeck; Funnel-Einträge und Otterdeck selbst fasst Otterdeck nie an.
- Vorschau gibt es nur, wenn die Seite sich einbetten lässt und von hier aus erreichbar ist. Eine http-App ist in einem über https geöffneten Otterdeck (Handy) nur über „In neuem Tab öffnen“ zu sehen.

## Veröffentlichen

Ein Tag baut auf GitHub ein Paket pro System (`otterdeck-win-x64.tar.gz`, `otterdeck-linux-x64.tar.gz`) und legt ein Release an (`.github/workflows/release.yml`). Die Tag-Nachricht wird zu den Versionshinweisen in den Einstellungen.

```
# Version in package.json erhöhen, committen, dann:
git tag -a v0.3.0 -m "Was neu ist"
git push origin v0.3.0
```

Installierte Otterdecks suchen alle paar Stunden nach einem neuen Release. „Jetzt aktualisieren“ lädt das Paket, entpackt es neben die laufende Version, stellt `current` um und startet neu, sobald kein Claude mehr arbeitet. Das läuft im Hintergrund: Einstellungen und die Karte in der Seitenleiste zeigen den Download in Prozent, dann das Einrichten; danach startet „Jetzt neu starten“ sofort (laufende Chats machen danach weiter). Die vorige Version bleibt liegen; zurück geht es, indem man ihren Namen in `current` schreibt. Lokal bauen: `npm run build && node bin/pack.mjs`.

Ein Git-Checkout (Entwicklung) aktualisiert sich nicht selbst: `git pull`, `npm run build`, dann meldet Otterdeck „Neue Version bereit“.

## Entwickeln

```
npm install
npm start          # aus dem Checkout starten (Startmenü-Eintrag dafür: bin\install-shortcut.ps1)
npm run dev        # Server mit Neustart bei Änderungen + Vite auf http://127.0.0.1:5173
npm run build      # Oberfläche nach dist/web
npm run typecheck
```

## Wie es funktioniert

- **Terminals:** `node-pty` (ConPTY) startet `claude` bzw. PowerShell. Ein unsichtbares Spiegel-Terminal (`@xterm/headless`) hält den Bildschirmstand, damit ein neu geöffnetes Fenster sofort alles zeigt.
- **Status:** Jeder Claude-Tab startet mit `--settings <Hooks>`. Die Hooks (`hook/otter-hook.mjs`) melden `UserPromptSubmit`, `PreToolUse`, `PermissionRequest`, `Stop` usw. an den Server. Deine eigenen Claude-Einstellungen bleiben unberührt.
- **Konten:** Jedes Projekt kann ein eigenes Claude-Konto nutzen (`CLAUDE_CONFIG_DIR`, erkannt werden `~/.claude` und `~/.claude-*`). Rechtsklick auf das Projekt.
- **Limits:** Die Limits-Karte zeigt unter jedem Limit eine dünne Verlaufslinie der letzten 7 Tage (Sitzungslimits: 24 Stunden). Die Werte sammelt der Server bei jeder Änderung in `usage-history.json` und hebt sie 14 Tage auf.
- **Sicherheit:** Der Server hört nur auf `127.0.0.1` und nimmt nur Anfragen von seiner eigenen Seite an. Hook-Meldungen tragen ein Token, das bei jedem Start neu erzeugt wird.
- **Daten:** `%APPDATA%\Otterdeck\state.json` (Projekte, Tabs), `server.log`.

## Geplante Läufe

Unter „Geplant“ in der Seitenleiste legst du Aufgaben an, die Claude zu festen Zeiten erledigt. Ein Lauf gehört zu einem Projekt und hat einen Namen, einen Auftrag (die erste Nachricht an Claude) und einen Rhythmus: täglich, werktags oder wöchentlich zu einer Uhrzeit, stündlich oder als eigener Cron-Ausdruck mit 5 Feldern (Minute Stunde Tag Monat Wochentag). Konto und Modell sind optional, sonst gilt der Standard des Projekts.

Jeder Lauf öffnet einen neuen Claude-Tab im Projekt, der den Namen des Laufs trägt. Otterdeck prüft alle 30 Sekunden und startet jeden Lauf höchstens einmal pro passender Minute. Arbeitet der Tab des letzten Laufs noch (oder wartet auf eine Antwort), wird der neue Lauf übersprungen. War Otterdeck zur geplanten Zeit aus, wird ein Lauf aus den letzten 12 Stunden beim Start einmal nachgeholt, ältere entfallen. Läufe, letzter Status und Tab stehen in `state.json` (`schedules`). „Jetzt ausführen“ startet einen Lauf sofort.

## Änderungen und Dateien

Rechts neben den Tabs (ein- und ausblenden mit dem Leisten-Knopf oben rechts):

- **Änderungen:** jede geänderte Datei live, nach Ordnern, mit `+/−`. Oben der Branch mit „voraus/hinterher“ gegenüber dem Remote. Vergleich „Seit letztem Commit“ oder „Gegenüber main“ (alles, was der Branch insgesamt ändert).
- **Diff:** Klick auf eine Datei öffnet ihre Änderungen als Tab. Über der Zeilennummer erscheint beim Darüberfahren ein Sprechblasen-Knopf für eine Anmerkung. „N Anmerkungen an Claude“ schickt alle als eine Nachricht in den zuletzt benutzten Claude-Tab des Projekts (oder startet einen neuen).
- **Dateien:** der Projektordner als Baum, Klick öffnet eine Datei zum Lesen (Bilder als Vorschau).

Git liest dabei mit `--no-optional-locks`, sonst würde jede Abfrage `.git/index` neu schreiben und der Datei-Beobachter eine Endlosschleife auslösen.

## Chat-Ansicht

Jeder Claude-Tab lässt sich zwischen **Terminal** und **Chat** umschalten (Kopfzeile oder Strg+Umschalt+Leertaste). Es ist dieselbe Sitzung: Der Chat liest Claudes Transkript live mit, und was du dort schreibst, tippt Otterdeck ins Terminal.

- Deine Nachricht erscheint sofort, Claudes Antworten als formatierter Text.
- Dateiänderungen stehen als Diff im Gespräch, kleine Schritte (Lesen, Suchen, Befehle) als kompakte Zeilen mit Details beim Anklicken.
- Die aktuelle Aufgabenliste steht als Karte da.
- Fragt Claude um Erlaubnis, gibt es „Erlauben“ und „Ablehnen“; für alles andere „Im Terminal antworten“.
- Nachrichten werden getippt, nicht eingefügt: Eingefügter Text käme bei Claude als fremdes Material an.
- Lange Chats zeigen zuerst ihr Ende (die letzten 3 MB des Transkripts); beim Hochscrollen kommt der Teil davor dazu, Stück für Stück bis zum Anfang.
- `/` öffnet die Befehle: zuerst die wichtigsten von Claude Code, dann Skills und eigene Befehle. Befehle, die Claude Code als Dialog zeigt (`/context`, `/model` …), sind mit „Terminal“ markiert und schalten nach dem Senden ins Terminal. Skills tragen eine kurze deutsche Beschreibung und, wo ihre Beschreibung es klar sagt, wann sie genutzt werden; beides schreibt Claude (Haiku) einmal im Hintergrund (`skill-hints.json` im Datenordner).
- `/btw <Frage>` fragt nebenbei, ohne Claude zu unterbrechen: Eine Kopie des Gesprächs antwortet (`claude -p --resume … --fork-session`, ohne Werkzeuge, nichts wird gespeichert). Die Antwort steht über dem Eingabefeld und gehört nicht zum Gespräch.
- Spracheingabe (Mikrofon im Eingabefeld, klicken oder gedrückt halten): In einem Claude-Tab am PC hört Claude Code selbst zu (`/voice`). Otterdeck hält dafür die Leertaste im Terminal des Tabs gedrückt (alle 33 ms ein Leerzeichen, wie eine gehaltene Taste), liest die erkannten Wörter live aus Claudes Eingabefeld, nimmt sie danach mit Strg+U wieder heraus und setzt sie ins Textfeld. Vorher schaltet Otterdeck Voice im Konto ein (`voice: {enabled: true, mode: "hold"}` in `settings.json`, Claude Code liest das nach etwa 2 s neu). Auf dem Handy und in Antigravity-Tabs erkennt der Browser die Sprache (Web Speech API; Chrome schickt den Ton an Google, Safari an Apple). Enter übernimmt und sendet, Esc verwirft.
- Sprache und Mikrofon wählt das kleine Menü links vom Mikrofon. Die Sprache ist Claude Codes Einstellung `language` in allen Konten (sie gilt dort auch für die Antworten) und für den Browser. Claude Code nimmt immer mit dem Standardmikrofon des Rechners auf; die Auswahl macht das gewählte zum Standard (Windows: `bin/audio-input.ps1`, Linux: `pactl`). Im Browser am PC wird das gewählte Mikrofon an die Erkennung übergeben, wo der Browser das kann.

## Chats in der Claude-Desktop-App

Claude-Chats aus Otterdeck erscheinen auch in der Claude-Desktop-App unter Code (Einstellung „Chats in der Claude-Desktop-App“, an). Die App listet nur Sitzungen, für die sie einen Eintrag hat: `claude-code-sessions/<Konto>/<Organisation>/local_<id>.json` in ihrem Datenordner (`%APPDATA%\Claude`, `~/Library/Application Support/Claude`, `~/.config/Claude`), mit der Sitzungs-ID von Claude Code als `cliSessionId`. Otterdeck schreibt einen solchen Eintrag für jeden Claude-Tab, in den Ordner des Kontos, mit dem die App angemeldet ist, und hält Titel, Zeit und „archiviert“ aktuell, solange die App den Eintrag nicht selbst geändert hat (`server/desktopSync.ts`, alle 20 s). Die App liest die Einträge beim Start; neue Chats erscheinen also nach dem nächsten Start der App.

Die App setzt Chats mit Claude Code im Ordner `~/.claude` fort. Chats anderer Konten (etwa `~/.claude-work`) bekommen dort einen Hardlink auf ihr Transkript: dieselbe Datei unter zweitem Namen, keine Kopie. Weiterschreiben in der App läuft mit dem Konto der App. Löschen in Otterdeck entfernt auch Eintrag und Hardlink.

## Chats archivieren und löschen

Auf der Seite **Chats** und unter „Weitermachen“ hat jeder Chat ein Menü („…“ oder Rechtsklick):

- **Archivieren** blendet den Chat aus: Er fehlt danach auf der Chats-Seite, unter „Weitermachen“ und in der Suche und steht unter Chats → Archiv. Claude Code behält ihn (auch `/resume` findet ihn weiter). Die Liste steht als `archived` in `state.json`.
- **Löschen** entfernt den Chat endgültig von diesem Gerät, nach einer Rückfrage im Menü: das Transkript in jedem Ordner, in den er kopiert wurde, seinen Ordner mit Subagenten und Werkzeug-Ergebnissen, `session-env` und `file-history`, dazu seine Zeilen in Claudes Eingabeverlauf (`history.jsonl`), in allen Konten. Ein offener Tab mit dem Chat wird vorher geschlossen. Rückgängig machen geht nicht. Antigravity-Chats lassen sich nur archivieren.

Zum Testen von Rückfragen: Testserver mit `OTTER_CLAUDE_ARGS="--permission-mode default"` starten.

## Neue Versionen

Ändert sich Otterdecks Code, zeigt die Seitenleiste „Neue Version bereit“. Der Neustart wartet, bis kein Claude mehr arbeitet; danach setzen alle Tabs ihr Gespräch fort und das Fenster lädt sich neu. Im Terminal: `node bin/otter.mjs restart`.

## Tastenkürzel

| | |
|---|---|
| Strg+Umschalt+Enter | neuer Claude-Tab |
| Strg+Umschalt+^ | neue Shell |
| Strg+Umschalt+J | nächste Sitzung, die auf dich wartet |
| Strg+Umschalt+Leertaste | Claude-Tab: Terminal ↔ Chat |
| Strg+Umschalt+↑ / ↓ | Projekt wechseln |
| Strg+Umschalt+← / → oder 1–9 | Tab wechseln |
| Strg+C / Strg+V | kopieren (bei Auswahl) / einfügen |
