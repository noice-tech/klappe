# Klappe aktualisieren

So bringst du ein laufendes Klappe auf die neueste Version. Deine Ordner, Dateien, Links und
Einstellungen bleiben. Entwicklerwissen ist nicht nötig; es dauert etwa 15 Minuten, beim ersten Mal etwas
länger. English: [UPDATE.md](UPDATE.md)

Lies alles einmal durch, bevor du anfängst. Die Knöpfe bei Cloudflare und GitHub stehen hier mit ihren
englischen Namen und ändern sich ab und zu: Wenn eine Beschriftung anders aussieht, nimm die naheliegendste.
`klappe` und `klappe-db` sind die vorgeschlagenen Namen; hast du andere gewählt, nimm deine.

## 1. Nachsehen, was neu ist

1. Öffne in Klappe die **Einstellungen**; ganz unten steht deine Version. Steht dort keine, hast du 0.1.0
   oder älter.
2. Lies im [Changelog](https://github.com/noice-tech/klappe/blob/main/CHANGELOG.md) (auf Englisch), was über
   deiner Version steht. Ein Update bringt auch mit, was unter „Unreleased“ steht; die Versionsnummer ändert
   sich erst mit dem nächsten Release.
3. Lies [Abschnitt 6](#6-was-die-einzelnen-versionen-brauchen) für jede Version über deiner. Bei den meisten
   musst du nichts tun.

## 2. Vorbereiten

1. **Nach unfertigen Uploads sehen.** Steht im Dashboard bei einem Ordner „unfertiger Upload“, lädt dort noch
   jemand hoch oder wurde unterbrochen. Warte, bis alles fertig ist, oder sag Bescheid. Ein Update kann
   Uploads unterbrechen, und manche Updates brechen unfertige Uploads ab (Abschnitt 6 sagt, welche); diese
   Dateien müssen dann noch einmal von vorn hochgeladen werden. Fertige Dateien sind nicht betroffen.
2. **Datum und Uhrzeit aufschreiben**, mit Zeitzone. Das ist dein Sicherungspunkt: Cloudflare hebt den
   Verlauf deiner Datenbank auf (das heißt dort Time Travel), im kostenlosen Tarif **7 Tage**, mit Workers
   Paid **30 Tage**, und kann jede Minute daraus wiederherstellen. Einschalten musst du dafür nichts.
3. **Neue Secrets oder Variablen anlegen**, falls Abschnitt 6 welche verlangt: **Workers & Pages → klappe →
   Settings → Variables and Secrets**. Ändere oder lösche die vorhandenen nur, wenn Abschnitt 6 das sagt.

Weiter geht es mit Abschnitt 3, wenn du den Knopf **Deploy to Cloudflare** benutzt hast, oder mit
Abschnitt 4, wenn du von deinem eigenen Computer aus deployst.

## 3. Aktualisieren nach „Deploy to Cloudflare“

Der Knopf hat auf GitHub deine eigene Kopie von Klappe angelegt. Sie ist kein Fork, deshalb gibt es bei
GitHub keinen Knopf „Sync fork“ dafür. Stattdessen führst du die neue Version mit ein paar Befehlen mit deiner
Kopie zusammen. Sie laufen in einem Terminal im Browser (GitHub Codespaces); installieren musst du nichts.
Private GitHub-Konten haben dafür ein kostenloses Monatskontingent, das bei Weitem reicht.

1. Finde deine Kopie: Unter **Workers & Pages → klappe → Settings → Build** steht das **Git repository**.
   Öffne es auf GitHub.
2. Klicke auf **Code → Codespaces → Create codespace on main**. Warte, bis unten im Editor ein Terminal
   mit einer Zeile erscheint, die auf `$` endet.
3. **Nur beim ersten Mal:** Füge diesen Block ins Terminal ein und drücke Enter. Er findet die
   Klappe-Version, aus der deine Kopie entstanden ist, und verbindet die beiden Verläufe. Er ändert keine
   Datei, und ihn noch einmal auszuführen schadet nicht.

   ```sh
   git fetch --no-tags https://github.com/noice-tech/klappe main
   start=$(git log --diff-filter=A --format=%H -- wrangler.jsonc | tail -n 1)
   base=$(for c in $(git rev-list FETCH_HEAD); do echo "$(git diff --name-only $start $c | wc -l) $c"; done | sort -n | awk 'NR==1 {print $2}')
   git diff --stat $base $start
   git merge -s ours --allow-unrelated-histories -m "Connect to the Klappe project" $base
   ```

   Über der letzten Zeile siehst du, welche Dateien Cloudflare beim Anlegen deiner Kopie geändert hat. Das
   sollte `wrangler.jsonc` sein und sonst nichts oder fast nichts. Ist die Liste lang, hör auf und lies
   [Abschnitt 5](#5-wenn-etwas-schiefgeht).

4. Hol die neue Version:

   ```sh
   git fetch --no-tags https://github.com/noice-tech/klappe main
   git merge --no-edit FETCH_HEAD
   ```

   Steht dort **CONFLICT**, hör auf und lies Abschnitt 5. Veröffentlicht ist noch nichts.

5. **Prüfe deine Namen.** In `wrangler.jsonc` steht, welche Datenbank und welcher Speicher zu deinem Klappe
   gehören:

   ```sh
   git diff FETCH_HEAD -- wrangler.jsonc
   ```

   Zeilen mit `-` sind die Werte des Projekts, Zeilen mit `+` deine. Du musst eine `+`-Zeile mit **deiner
   eigenen `database_id`** sehen, also nicht `00000000-0000-…`. Hast du beim Einrichten eigene Namen gewählt,
   stehen auch sie mit `+` da: `name`, `database_name` oder `bucket_name`. Fehlt deine `database_id`, **mach
   nicht weiter**, sondern lies Abschnitt 5. (Endet die Ausgabe nicht von selbst, drücke `q`.)

6. Veröffentliche sie:

   ```sh
   git push
   ```

   Cloudflare bemerkt das, baut die neue Version, aktualisiert die Datenbank und schaltet dann um.
   Du kannst unter **Workers & Pages → klappe → Deployments** zusehen; es dauert 2 bis 5 Minuten.

7. Prüfe das Ergebnis wie unten beschrieben. Lösche danach den Codespace unter
   [github.com/codespaces](https://github.com/codespaces), damit er dein Kontingent nicht verbraucht.

Arbeitest du lieber am eigenen Computer, klone deine Kopie mit Git und führe dort dieselben Befehle aus.

### Ergebnis prüfen

1. Lade das Dashboard neu und melde dich an, falls gefragt. Die **Einstellungen** zeigen die Version, und alle
   deine Ordner sind da.
2. Öffne einen Ordner und lade eine Datei herunter.
3. Nennt der Changelog neue Migrationen (Änderungen an der Datenbank), kannst du prüfen, ob sie angekommen
   sind: Öffne **Storage & databases → D1 → klappe-db → Console** und führe die Zeile unten aus. Die höchste
   Nummer sollte zur letzten Datei im
   [Ordner migrations](https://github.com/noice-tech/klappe/tree/main/migrations) passen.

   ```sql
   SELECT name, applied_at FROM d1_migrations ORDER BY id;
   ```

War während des Updates eine Ordnerseite offen, lade sie neu.

## 4. Ein Deployment vom eigenen Computer aktualisieren

Für einen Klon von `noice-tech/klappe`, den du mit Wrangler deployst. Bereite alles wie in Abschnitt 2 vor.
Hast du deine Änderungen an `wrangler.jsonc` noch nicht committet, mach das zuerst. Dann:

```sh
git pull --no-rebase https://github.com/noice-tech/klappe main
git diff FETCH_HEAD -- wrangler.jsonc             # deine database_id und Namen müssen noch da sein (+)
pnpm install
pnpm exec wrangler d1 migrations list DB --remote # was sich an der Datenbank ändert
pnpm build
pnpm run deploy
pnpm exec wrangler d1 migrations list DB --remote # meldet jetzt, dass nichts mehr offen ist
```

`pnpm run deploy` prüft, ob der Build da ist, wendet die Migrationen an und deployt dann den Worker. Schreib das `run` mit:
`pnpm deploy` allein kann als pnpms eigener Befehl gleichen Namens verstanden werden. Danach
[prüfst du das Ergebnis](#ergebnis-prüfen).

## 5. Wenn etwas schiefgeht

Deine Dateien liegen im R2-Speicher, und kein Schritt hier rührt sie an. Lösche nicht den Worker, die Datenbank
oder den Bucket, um „neu anzufangen“: Nur so gehen Dateien endgültig verloren.

### Vor `git push`

An deiner Seite hat sich noch nichts geändert.

- **CONFLICT nur in `wrangler.jsonc`:** Das passiert, wenn die Datei in deiner Kopie neu geschrieben wurde, zum
  Beispiel ohne ihre Kommentare. Der Block unten nimmt die Fassung des Projekts und trägt deine vier Namen wieder
  ein. Was du darin sonst selbst geändert hast, musst du erneut eintragen. Mach danach mit Schritt 5 weiter; dort
  siehst du, ob deine Namen da sind.

  ```sh
  mine=$(git show HEAD:wrangler.jsonc)
  git checkout --theirs wrangler.jsonc
  for key in name database_name database_id bucket_name; do
    value=$(echo "$mine" | grep -o "\"$key\": *\"[^\"]*\"" | head -n 1 | cut -d '"' -f 4)
    [ -z "$value" ] || perl -0pi -e "s/\"$key\": *\"[^\"]*\"/\"$key\": \"$value\"/" wrangler.jsonc
  done
  git add wrangler.jsonc
  git commit --no-edit
  ```

- **CONFLICT in anderen Dateien:** Du und das Projekt habt dieselben Zeilen geändert. Geh mit `git merge --abort`
  zurück und öffne ein Issue, wie unten beschrieben, außer du weißt, wie man den Konflikt löst.
- **Eine lange Dateiliste in Schritt 3, oder deine `database_id` fehlt in Schritt 5:** Lösche den Codespace.
  Alles darin, was nicht gepusht wurde, ist dann weg, und deine Kopie auf GitHub ist wie vorher.

### Der Build scheitert

Deine alte Version läuft weiter. Öffne den fehlgeschlagenen Build unter **Workers & Pages → klappe →
Deployments** und sieh dir das Ende des Logs an.

- **Er endet vor oder bei „migrations“:** Klicke einmal auf **Retry build**. Eine gescheiterte Migration wird
  zurückgenommen, die davor bleiben.
- **Im Log steht etwas von einem Tageslimit der Datenbank:** Im kostenlosen Tarif beginnt es um 00:00 UTC neu. Klicke
  danach auf **Retry build**. Zeigt Klappe Fehler und du kannst nicht warten, stelle die Datenbank wie unten wieder her
  (nur Schritt 2).
- **Klappe zeigt Fehler, obwohl der Build gescheitert ist:** Die Datenbank ist schon auf dem neuen Stand, die App
  noch nicht. Hilft ein neuer Versuch nicht, stelle die Datenbank wie unten wieder her (nur Schritt 2).

### Die neue Version funktioniert nicht: zurückgehen

App und Datenbank gehen getrennt zurück. **Ein Rollback des Workers setzt die Datenbank nicht zurück.** Eine
ältere Version kann nicht mit einer Datenbank arbeiten, aus der eine neuere etwas entfernt oder in der sie etwas
umbenannt hat. Enthielt das Update also Migrationen, mach beide Schritte. Enthielt es keine, reicht Schritt 1.

Das Wiederherstellen der Datenbank nimmt alles seit dem gewählten Zeitpunkt zurück: Seitdem angelegte Ordner und
geänderte Einstellungen sind weg, seitdem hochgeladene Dateien erscheinen nicht mehr und müssen noch einmal
hochgeladen werden, und seitdem gelöschte Dateien erscheinen wieder, lassen sich aber nicht herunterladen.
Entscheide dich also schnell, und stelle nichts wieder her, wenn schon länger mit der neuen Version gearbeitet
wurde; hol dir dann lieber Hilfe.

1. **Die App:** **Workers & Pages → klappe → Deployments**, bei der Version von vor dem Update auf **⋯** klicken,
   dann auf **Rollback**.
2. **Die Datenbank:** Melde dich in einem Codespace wie in Abschnitt 3 (oder in deinem Klon) bei Cloudflare an.
   Du bekommst einen Link und einen Code, den du im Browser bestätigst:

   ```sh
   npx wrangler@4 login --device
   ```

   Stelle dann den aufgeschriebenen Zeitpunkt wieder her, in dieser Form und mit deiner Zeitzone am Ende
   (`+01:00` ist deutsche Winterzeit, `+02:00` Sommerzeit):

   ```sh
   npx wrangler@4 d1 time-travel restore DB --timestamp="2027-01-15T14:30:00+01:00"
   ```

   Antworte mit `y`. Bewahre das **Bookmark** auf, das am Ende erscheint: Damit kannst du das Wiederherstellen
   rückgängig machen (`npx wrangler@4 d1 time-travel restore DB --bookmark=…`).

Öffne das Dashboard und prüfe deine Ordner. Deine Kopie auf GitHub enthält noch die neue Version. **Pushe also
nichts und wiederhole keinen Build**, bis es eine Korrektur gibt; sonst wird die neue Version wieder deployt.
Gibt es eine, fang wieder bei Abschnitt 1 an.

### Hilfe holen

Öffne ein [Issue](https://github.com/noice-tech/klappe/issues) mit deiner alten Version, dem Schritt und den
letzten 20 Zeilen der Ausgabe. Lass Passwörter, Ordner-Links und deine `database_id` weg.

## 6. Was die einzelnen Versionen brauchen

Hier stehen nur Versionen, bei denen du etwas tun musst oder die sich beim Aktualisieren anders verhalten. Die
neueste zuerst. Überspringst du mehrere Versionen, erledige alle, die älteste zuerst.

### Nach 0.1.0: Konten, Gäste und ein Team

Klappe hat jetzt Konten statt nur eines Passworts: für dich, für Gäste, mit denen du einen Ordner teilst, und für ein
Team. Lege **vor** dem Update ein neues Secret an, sonst **kann sich danach niemand anmelden** (Ordner-Links, Uploads
und Downloads würden weiter funktionieren).

**Vor dem Update**

1. Öffne **Workers & Pages → klappe → Settings → Variables and Secrets** und lege **BETTER_AUTH_SECRET** mit dem Typ
   **Secret** an. Der Wert sind mindestens 32 zufällige Zeichen: Lass sie deinen Passwort-Manager erzeugen oder führe
   `openssl rand -base64 32` aus. Speichern und deployen; deine jetzige Version beachtet es nicht.
2. Optional: Lege **OWNER_EMAIL** mit deiner E-Mail-Adresse an. Das geht auch später.
3. Lass **OWNER_PASSWORD**, wie es ist. Damit meldest du dich weiterhin an.
4. Sorge dafür, dass gerade niemand hochlädt (Abschnitt 2). Während des Updates ist die Datenbank für einen Moment
   schon neu und die App noch nicht; dann zeigt Klappe Fehler. Unfertige Uploads bleiben erhalten und gehen weiter,
   wenn dieselben Dateien noch einmal ausgewählt werden.

**Was das Update von selbst mitbringt**

- In `wrangler.jsonc`: ein Binding zum Senden von E-Mails (`EMAIL`), einen zweiten Zeitplan (Cron), der alle 2 Minuten
  für E-Mails bei neuen Dateien läuft, die Einstellung `nodejs_compat` und `keep_vars`, damit Variablen aus dem
  Dashboard erhalten bleiben. Du musst dafür nichts anlegen, und solange E-Mail nicht eingerichtet ist, hat der
  Zeitplan nichts zu tun. Bis der neue Zeitplan läuft, kann es bei Cloudflare bis zu 15 Minuten dauern.
- In der Datenbank: die Migrationen `0005` bis `0010`. Deine Ordner, Dateien und Links bleiben. `0005` entfernt auch
  Spalten; **zurückzugehen braucht also auch das Wiederherstellen der Datenbank** (Abschnitt 5).
- Der kostenlose Tarif erlaubt 5 Zeitpläne pro Konto, Klappe nutzt jetzt 2. Scheitert das Deployment daran, entferne
  einen bei einem anderen Projekt.
- Hast du im kostenlosen Tarif mehr als etwa **25.000 Dateien**, aktualisiere gleich nach 00:00 UTC oder wechsle vorher
  zu Workers Paid: Die Migrationen schreiben bis zu 3 Datenbankzeilen pro Datei, und der kostenlose Tarif erlaubt
  100.000 am Tag.

**Nach dem Update**

Alle Browser sind einmal abgemeldet. Melde dich mit deinem Inhaber-Passwort an; erscheint zuerst ein Formular für die
E-Mail-Adresse, klicke auf **Mit dem Inhaber-Passwort anmelden**. Deine Ordner, Dateien und Links sind unverändert, und
die Dateien, die du angemeldet hochgeladen hast, gehören zu deinem Konto. Steht dort „Die Anmeldung ist nicht
eingerichtet“, fehlt **BETTER_AUTH_SECRET** oder es ist zu kurz: Lege es an und deploye.

**Was sich ändert**

- **Wer einen Link hat, muss nichts tun.** Alle Ordner, die du schon hast, bleiben für **alle mit dem Link** offen, und
  unfertige Uploads gehen weiter. Das Dashboard markiert diese Ordner; klicke auf **Teilen**, um Personen einzuladen und
  den offenen Link auszuschalten. Wer den Link hat, sieht jetzt auch laufende Uploads von anderen und Kommentare zu
  Videos, dein Team dabei nur unter deinem Anzeigenamen.
- **Neue Ordner sind geschlossen**, bis du Personen einlädst oder den Link öffnest.
- **Anmelden:** Du bleibst angemeldet, solange du einmal im Jahr vorbeikommst. Ein neues **OWNER_PASSWORD** meldet
  andere Browser nicht mehr ab; dafür gibt es **Überall abmelden** auf der Seite **Konto**.
- **Nutzt ihr das Inhaber-Passwort zu mehreren,** habt ihr alle dasselbe Konto. Lade die anderen unter
  **Einstellungen → Team** ein, damit jeder ein eigenes hat, und ändere danach **OWNER_PASSWORD**. Siehe
  [Dein Team](SETUP.de.md#dein-team).
- **E-Mail ist optional.** Solange du sie nicht einrichtest, sendet Klappe keine und zeigt dir Einladungslinks zum
  Verschicken. Zum Einrichten legst du **EMAIL_FROM** an: siehe
  [Anmeldelinks per E-Mail](SETUP.de.md#anmeldelinks-per-e-mail). Ab dann bekommen Inhaber und Gäste auch **E-Mails bei
  neuen Dateien**, Teammitglieder nur, wenn sie sie einschalten. Möchtest du das nicht, schalte es gleich nach dem
  Einrichten unter **Einstellungen → Benachrichtigungen** aus.

### 0.1.0

Nichts einzurichten. Stammt deine Kopie von vor dem **16. Dezember 2026**, bricht das Update alle unfertigen
Uploads ab; sorge also dafür, dass es keine gibt. Von hier zu einer so alten Kopie zurückzugehen, braucht auch
das Wiederherstellen der Datenbank.
