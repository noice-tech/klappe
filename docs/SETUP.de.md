# Klappe einrichten

Für die Person, die Klappe jeden Tag benutzt; Entwicklerwissen ist nicht nötig. Es dauert etwa
20 Minuten. Am Ende hast du deine eigene Transfer-Seite, dein Passwort und einen ersten
Ordner zum Teilen. English: [SETUP.md](SETUP.md)

**Du brauchst** ein kostenloses **Cloudflare**-Konto, ein kostenloses **GitHub**-Konto
([github.com/signup](https://github.com/signup)), in dem Cloudflare deine Kopie von Klappe ablegt,
und eventuell eine Kreditkarte, wenn du R2 (Cloudflares Dateispeicher) einschaltest. Innerhalb des
kostenlosen Kontingents wird nichts berechnet; siehe [Abschnitt 6](#6-kosten-und-limits). Die
Knöpfe im Cloudflare-Dashboard stehen hier mit ihren englischen Namen und ändern sich ab und zu:
Wenn eine Beschriftung anders aussieht, nimm die naheliegendste.

## 1. R2 einschalten

1. Lege unter [dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up) ein Konto an und
   bestätige deine E-Mail-Adresse.
2. Öffne **Storage & databases → R2** und klicke auf den Knopf zum Aktivieren (oder Kaufen) von R2.
   Dabei wird noch kein Speicher angelegt, und es kostet für sich nichts.

Mach das **vor** Schritt 2: Bei einem neuen Konto kann das Deployment den Speicher erst anlegen,
wenn R2 eingeschaltet ist.

## 2. Deployen

1. Öffne <https://github.com/noice-tech/klappe> und klicke auf **Deploy to Cloudflare**. Melde dich
   an, falls gefragt.
2. Klicke auf **Connect GitHub**, wenn gefragt, und wähle dein Konto. Cloudflare legt dort eine
   private Kopie von Klappe an.
3. Auf der Einrichtungsseite lässt du die vorgeschlagenen Namen (`klappe`, `klappe-db`,
   `klappe-files`). Der Projektname wird Teil deiner Web-Adresse. Dann füllst du aus:
   - **OWNER_PASSWORD**: dein Passwort, eine lange Passphrase mit mindestens 12 Zeichen, zum Beispiel
     vier zufällige Wörter. Speichere es in deinem Passwort-Manager. Wer es kennt, kann alle Ordner
     sehen und löschen.
   - **BETTER_AUTH_SECRET**: mindestens 32 zufällige Zeichen, die die Anmeldung schützen. Lass sie
     deinen Passwort-Manager erzeugen oder führe `openssl rand -base64 32` aus. Du musst sie nie
     wieder eingeben. Ohne sie kann sich niemand anmelden.
   - **OWNER_EMAIL**: deine E-Mail-Adresse. Optional; du brauchst sie, um dich mit deiner
     E-Mail-Adresse anzumelden ([Abschnitt 5](#5-anmelden)).
   - **EMAIL_FROM**: lass das erst einmal leer.
4. Klicke auf **Create and deploy** und warte 2 bis 5 Minuten, bis das Build-Log meldet, dass es
   fertig ist.
5. Suche gegen Ende des Build-Logs die Zeile **`[r2-lifecycle] done.`** Fehlt sie, stelle die Regel
   einmal von Hand ein: **R2 → klappe-files → Settings → Object lifecycle rules**, die Regel
   **„Abort incomplete multipart uploads“** bearbeiten und auf **30 Tage** setzen. Sonst verwirft
   Cloudflare einen unfertigen großen Upload 7 Tage nach seinem _Start_, auch wenn noch jemand hochlädt.

## 3. Anmelden und den ersten Ordner teilen

1. Unter **Workers & Pages → klappe** steht deine Adresse, zum Beispiel
   `https://klappe.dein-name.workers.dev`. Öffne sie mit **/admin** am Ende, gib dein Passwort ein
   und setze ein Lesezeichen. Du bleibst in diesem Browser angemeldet, solange du mindestens
   einmal im Jahr vorbeikommst.
2. Optional: Unter **Einstellungen** legst du deinen Namen, Logo und Akzentfarbe fest (alle, die einen Ordner öffnen, sehen sie), dazu die Standard-Laufzeit und die Speicherlimits.
3. Klicke auf **Neuer Ordner**, gib einen Namen ein, den alle Beteiligten wiedererkennen (zum Beispiel
   „Müller Imagefilm – Rohmaterial“), wähle, wie lange der Link gilt (7, 30 oder 90 Tage, ein Datum
   oder unbegrenzt), und klicke auf **Ordner anlegen**.
4. Klicke auf **Personen einladen** und teile den Ordner. Oder setze vor dem Anlegen den Haken bei **Alle mit dem
   Link** und verschicke einfach den Link.

Der Link sieht so aus: `https://…/mueller-imagefilm-rohmaterial-k7p2xq9mfa3d`. Die 12 Zeichen am
Ende sind der Schlüssel.

**Einen Ordner mit Gästen teilen:** Öffne den Ordner und klicke auf **Teilen**. Gib E-Mail-Adresse und Namen ein und
wähle, was die Person darf: **Darf ansehen** heißt ansehen und herunterladen, **Darf hochladen** heißt zusätzlich
hochladen und eigene Dateien löschen. Die Person bekommt eine E-Mail mit einem Link, der 7 Tage und nur einmal gilt
und sie anmeldet; danach findet sie den Ordner unter **Mit Ihnen geteilt**. Im selben Fenster siehst du, wer Zugriff
hat, schickst eine Einladung noch einmal und entfernst Personen. Wer entfernt wird, ist sofort ausgesperrt, außer **Alle mit dem Link** ist eingeschaltet. Gäste
sehen an deinen Dateien den Anzeigenamen aus den Einstellungen, nie deinen eigenen Namen oder deine E-Mail-Adresse,
und außerdem die Namen der anderen Gäste im selben Ordner.

Ohne E-Mail auf deiner Instanz ([Abschnitt 5](#anmeldelinks-per-e-mail)) zeigt Klappe dir den Einladungslink, und du
verschickst ihn selbst. Wer ihn zuerst öffnet, ist als dieser Gast angemeldet; schicke ihn also nur an diese Person.
Um sich später oder auf einem anderen Gerät wieder anzumelden, braucht ein solcher Gast einen neuen Link: Klicke auf
**Erneut senden**. Oder schalte Passwörter ein (Abschnitt 5), dann kann er auf der Seite **Konto** eines festlegen.

**Alle mit dem Link:** Ordner sind anfangs geschlossen. Im selben Fenster kannst du erlauben, dass alle, die den Link
haben, den Ordner ohne Anmeldung öffnen und hochladen. Das Dashboard markiert diese Ordner. Schalte es aus, wenn du es
nicht mehr brauchst; eingeladene Personen behalten ihren Zugriff. Unter **Einstellungen → Teilen** schaltest du es für
alle Ordner auf einmal aus.

**Wer einen Ordner öffnet**, sieht deinen Namen und dein Logo, den Ordnernamen, die vorhandenen Dateien und
**Alles herunterladen**. Zum Hochladen lassen sich Kamerakarten oder Ordner auf die Seite ziehen (oder über
**Dateien auswählen** / **Ordner auswählen** hinzufügen), und die Ordnerstruktur bleibt erhalten.
Dateien, die du hochlädst, erscheinen unter deinem Namen. Selbst hochgeladene Dateien lassen sich
wieder löschen: neben der Datei auf **ⓘ** klicken, dann auf **Datei löschen**, oder bei einem
Ordner auf den Papierkorb. Ohne Konto geht das nur in dem Browser, aus dem die Dateien kamen, solange dessen
Cookies erhalten bleiben; ein eingetippter Name erscheint als „nicht geprüft“. Du kannst jede Datei und jeden Ordner löschen.

**Ordner im Ordner:** Ein Klick auf den Namen öffnet einen Ordner. Uploads landen dann darin, und er lässt sich
einzeln herunterladen. Wer hochladen darf, kann mit **Neuer Ordner** weitere anlegen; umbenennen, verschieben und
löschen könnt nur du und dein Team (**⋯** neben dem Ordner), ebenso Dateien verschieben (auf einen Ordner ziehen oder auswählen und
auf **Verschieben …** klicken). Solange in einen Ordner hochgeladen wird und einige Sekunden danach, lässt er sich nicht
umbenennen oder verschieben. Auch löschen lässt er sich erst, wenn keine Uploads mehr laufen.

**Videos ansehen:** Ein Klick auf den Namen spielt das Video ab, ohne es vorher herunterzuladen. Was
läuft, hängt vom Browser ab: H.264 in MP4 oder MOV geht überall, ProRes oder DNxHR muss man meist herunterladen.

**Videos kommentieren:** Neben dem Player lässt sich ein Kommentar zu der Stelle schreiben, die gerade zu sehen ist;
ein Klick darauf springt später wieder dorthin. Kommentieren können du, dein Team und alle, mit denen der Ordner
geteilt ist, sobald sie angemeldet sind. Wer nur den Link hat, kann mitlesen. Eigene Kommentare kann jeder bearbeiten
und löschen, du und dein Team könnt alle löschen. Ein neuer Upload beginnt ohne Kommentare.

**Unterbrochene Uploads** (Laptop zugeklappt, WLAN weg, Browser neu gestartet) erscheinen als
„N Dateien wurden nicht fertig hochgeladen“. Wer dieselben Dateien noch einmal auswählt oder
hineinzieht, in jedem Browser, schickt nur die fehlenden Teile. Gäste müssen dafür als dieselbe Person
angemeldet sein.

**Laufende Uploads** sehen alle mit Zugriff auf den Ordner in der Dateiliste: wer hochlädt, wie viel angekommen ist und
wie lange es noch dauern kann. Ohne Fortschritt seit 2 Minuten steht dort, dass der Upload stockt. Bei einer langsamen
Leitung (unter etwa 4,5 Mbit/s) kann das auch zwischen zwei Teilen eines laufenden Uploads passieren. Einen stockenden
Upload kannst du verwerfen. Nach einer Stunde ohne Fortschritt steht er im Kasten „N Dateien wurden nicht fertig
hochgeladen“, nach 7 Tagen wird er gelöscht.

**Öffnest du einen Ordner-Link angemeldet**, erscheinen oben deine Bedienelemente: teilen, Laufzeit ändern, belegten
Platz sehen, Link kopieren, **neuen Link** erzeugen (der alte gilt sofort nicht mehr) sowie Dateien
oder den ganzen Ordner löschen.

Abgelaufene Ordner zeigen „Dieser Transfer ist abgelaufen oder der Link ist falsch“, und ihre
Dateien werden innerhalb weniger Stunden automatisch gelöscht. Willst du einen Ordner behalten,
verlängere ihn im Dashboard, **bevor** er abläuft. Unbegrenzte Ordner werden nie automatisch
gelöscht.

## 4. Eigene Web-Adresse (optional)

Für eine Adresse wie `transfer.dein-name.de` muss die Domain im selben Konto von Cloudflare
verwaltet werden. Dann: **Workers & Pages → klappe → Settings → Domains & Routes → Add → Custom
Domain**, Adresse eingeben und **Add Custom Domain** klicken. Meist klappt es nach wenigen Minuten,
manchmal nach einer Stunde. Klappe kopiert Links mit der Adresse, die du gerade benutzt: Öffne das
Dashboard also über die neue Adresse (und melde dich dort einmal an), bevor du Links kopierst. Alte
Links funktionieren weiter.

## 5. Anmelden

Das **Inhaber-Passwort** (`OWNER_PASSWORD`) braucht sonst nichts und gilt, solange der erste Inhaber einer bleibt (siehe [Dein Team](#dein-team)). Mit einer E-Mail-Adresse
kannst du dich auch über einen Link per E-Mail oder mit einem eigenen Passwort anmelden. Was bei dir möglich ist,
zeigt Klappe unter **Einstellungen**; dort schaltest du es ein oder aus:

<!-- features: checked against src/shared/features.ts by test/unit/docs.test.ts -->

| Funktion                            | Braucht                                | Anfangs |
| ----------------------------------- | -------------------------------------- | ------- |
| Ordner für alle mit dem Link öffnen |                                        | An      |
| Anmelden mit E-Mail und Passwort    | Tarif Workers Paid                     | Aus     |
| Anmelden mit einem Link per E-Mail  | E-Mail-Versand über eine eigene Domain | An      |
| E-Mail bei neuen Dateien            | E-Mail-Versand über eine eigene Domain | An      |

Alle Secrets und Variablen unten findest du unter **Workers & Pages → klappe → Settings → Variables and Secrets**.
Nach einer Änderung speichern und deployen.

**Deine E-Mail-Adresse:** Lege **OWNER_EMAIL** an, falls du es leer gelassen hast. Es gilt ab deiner nächsten
Anmeldung. Deinen Namen, dein Passwort und die Browser, in denen du angemeldet bist, findest du in Klappe auf der
Seite **Konto**.

### Anmeldelinks per E-Mail

Du brauchst eine Domain, die Cloudflare im selben Konto verwaltet; eine Adresse mit `workers.dev` reicht nicht. Ohne
E-Mail funktioniert alles andere weiter.

1. Öffne im Cloudflare-Dashboard **Compute → Email Service → Email Sending**, klicke auf **Onboard Domain** und
   wähle deine Domain. Mit Wrangler: `npx wrangler email sending enable deine-domain.de`.
2. Lege die Variable **EMAIL_FROM** mit einer Absenderadresse dieser Domain an, zum Beispiel
   `klappe@deine-domain.de`. Auch **OWNER_EMAIL** muss gesetzt sein.
3. **Im kostenlosen Tarif** stellt Cloudflare nur an Adressen zu, die du bestätigt hast: Trage deine unter **Compute →
   Email Service → Email Routing → Destination Addresses** ein und bestätige die E-Mail, die du bekommst. Workers
   Paid sendet an alle; 3.000 E-Mails im Monat sind enthalten. Das gilt auch für Einladungen: Lässt
   sich eine E-Mail an einen Gast nicht senden, zeigt Klappe dir den Link zum Verschicken.
4. Gib auf der Anmeldeseite deine Adresse ein und klicke auf **Anmeldelink per E-Mail senden**. Der Link gilt
   15 Minuten und nur einmal. Klappe verrät nicht, ob es zu einer Adresse ein Konto gibt. Prüfe sie also, wenn nichts
   ankommt.

### E-Mails bei neuen Dateien

Ist E-Mail eingerichtet, schickt Klappe ein paar Minuten nach einem Upload eine E-Mail mit dem Ordner, den Dateien und
einem Link. Du und deine Gäste erfahren so von den Uploads der anderen, niemand von den eigenen. Uploads von **jemandem
mit dem Link** meldet Klappe nur dem Team. Anfangs ist das für dich und für Gäste an und für Teammitglieder aus. Alle
können es auf ihrer Seite **Konto** ändern, für einen einzelnen Ordner unter **⋯ → Benachrichtigungen …** im Ordner oder
über den Link in jeder E-Mail. Unter **Einstellungen → Benachrichtigungen** schaltest du es für alle aus. Im kostenlosen Tarif
bekommen Gäste diese E-Mails nur, wenn du ihre Adresse bei Cloudflare bestätigt hast (Schritt 3 oben).

### Dein eigenes Passwort

Ein Passwort sicher zu prüfen braucht mehr Rechenzeit, als der kostenlose Tarif erlaubt. Dafür brauchst du also
**Workers Paid**. Klappe kann deinen Tarif nicht erkennen. Schalte unter **Einstellungen** die Option **Anmelden mit
E-Mail und Passwort** ein und lege dein Passwort dann auf der Seite **Konto** fest.

Hast du es vergessen oder hat es jemand anderes festgelegt, melde dich auf anderem Weg an, öffne **Konto** und klicke
auf **Vergessen? Inhaber-Passwort verwenden**. Mit dem Inhaber-Passwort legst du ein neues fest; alle anderen Browser
werden dabei abgemeldet.

### Dein Team

Unter **Einstellungen → Team** laden Inhaber die Menschen ein, mit denen sie arbeiten, in einer von zwei Rollen:

- **Teammitglied:** öffnet und verwaltet alle Ordner und kann Gäste dazu einladen. Kein Zugriff auf Team,
  Einstellungen und Kosten.
- **Inhaber:** darf alles. Es kann mehrere geben, und mindestens einer bleibt immer.

Die Einladung gilt 7 Tage und nur einmal; die Rolle gilt, sobald sie angenommen ist. Lässt sich keine E-Mail senden,
zeigt Klappe dir den Link zum Verschicken. Ohne E-Mail können nur Inhaber jemandem, der schon ein Konto hat, einen
neuen Link zum Anmelden geben.

Eine neue Rolle oder das Entfernen gilt sofort. Wer zum **Gast** wird, öffnet keinen Ordner mehr, bis du einen mit
ihm teilst. Einladungslinks für Gäste, die diese Person kopiert hat und die noch niemand benutzt hat, gelten nicht
mehr; neue bekommst du im Ordner über **Teilen**. Wen du **entfernst**, der wird abgemeldet und sein Konto gelöscht; seine Ordner, Dateien und Kommentare
bleiben und stehen für das Team unter „Ehemaliges Teammitglied“. Unfertige Uploads kann nur noch das Team fortsetzen.

**OWNER_PASSWORD und OWNER_EMAIL gehören zum Konto des ersten Inhabers.** Entfernt ein anderer Inhaber dieses Konto
oder gibt ihm eine andere Rolle, dann:

- Das bisherige **OWNER_PASSWORD** gilt nicht mehr, damit sich niemand nach dem Ausscheiden noch damit anmelden kann.
  Lege gleich ein **neues** fest. Es meldet dich als den Inhaber an, der am längsten dabei ist, und ist dein Weg
  zurück, wenn sonst nichts geht. Geht auch dieser Inhaber, endet es genauso.
- **OWNER_EMAIL** hat keine Wirkung mehr: Es bringt weder das Konto zurück noch macht es jemanden zum Inhaber.
- Änderst du später **BETTER_AUTH_SECRET**, lege auch ein neues **OWNER_PASSWORD** fest. Das alte erkennt Klappe
  danach nicht mehr.

Kannte jemand anderes, der geht, das Passwort, ändere es ebenfalls.

### Das Inhaber-Passwort ändern

Bearbeite **OWNER_PASSWORD**. Angemeldete Browser bleiben angemeldet. Könnte jemand anderes das Passwort kennen,
öffne zusätzlich **Konto** und klicke auf **Überall abmelden**; das beendet sofort alle deine Sitzungen. Ordner-Links
bleiben gleich. Ein neues **BETTER_AUTH_SECRET** meldet alle ab. Ist schon einmal ein Inhaber gegangen, ändere
**OWNER_PASSWORD** gleich mit, sonst kann das Passwort von damals wieder gelten (siehe [Dein Team](#dein-team)).

## 6. Kosten und Limits

Klappe läuft im **kostenlosen Workers-Tarif** von Cloudflare. Geld kosten nur **gespeicherte
Dateien** über dem kostenlosen Kontingent; Downloads sind immer kostenlos.

- **Speicher:** Die ersten **10 GB** sind jeden Monat frei. Darüber kostet R2 **0,015 $ pro GB
  und Monat**; ab dem 15. März 2027 sind es 0,0185 $, bei R2-Abos ab 2027 von Anfang an (aktuell auf
  [der Preisseite](https://developers.cloudflare.com/r2/pricing/)). Zum neuen Preis kosten
  100 GB einen Monat lang etwa 1,70 $, 1 TB etwa 18 $. Bezahlt wird nur, solange Dateien liegen;
  abgelaufene und gelöschte Ordner kosten nichts mehr, sobald die Bereinigung sie entfernt hat.
  Unter **Einstellungen** siehst du deinen Gesamtspeicher und eine Schätzung der monatlichen Kosten.
- **Deine Limits** (Dashboard → Einstellungen): standardmäßig 500 GB pro Ordner und **2 TB
  insgesamt**. Das Gesamtlimit kann Geld kosten; setze es auf **10 GB**, wenn Klappe nie etwas
  kosten soll. Uploads über einem Limit werden mit einer klaren Meldung abgelehnt. Unfertige
  Uploads zählen mit, bis sie fertig sind oder abgebrochen werden. Ein neues Ordner-Limit gilt für
  danach angelegte Ordner.
- **Tageskontingent** des kostenlosen Tarifs (Neustart um **00:00 UTC**, 01:00/02:00 deutscher
  Zeit): etwa **390 GB große Dateien** oder etwa **10.000 kleine Dateien** Upload pro Tag und
  100.000 Anfragen. Jede offene Seite, die einen Upload verfolgt, stellt davon etwa 720 pro Stunde.
  Ist es aufgebraucht, pausiert die ganze Seite mit einer Meldung bis Mitternacht
  UTC; laufende Uploads warten und machen dann von selbst weiter. Einen Ordner mit 10.000 Dateien
  von Hand zu löschen braucht etwa 40 % eines Tageskontingents; lässt du ihn ablaufen, verteilt
  sich die Arbeit. Brauchst du regelmäßig mehr, wechsle zu **Workers Paid** (5 $ im Monat,
  Workers & Pages → Plans).
- Einzelne Dateien dürfen bis etwa **879 GB** groß sein, soweit Ordner- und Gesamtlimit es
  erlauben.
- **Anmeldeversuche** sind für jeden Anmeldeweg auf etwa 10 pro Minute und Netzwerk begrenzt.
  Cloudflare zählt das pro Standort, daher kann es in der Praxis ein paar Versuche mehr dauern, bis
  gesperrt wird.

## 7. Große Downloads

- **Chrome und Edge:** „Alles herunterladen“ fragt nach einem Ordner und schreibt die Dateien
  direkt hinein. Startest du es erneut in denselben Ordner, werden fertige Dateien übersprungen und
  halbfertige fortgesetzt.
- **Safari und Firefox:** „Alles herunterladen“ liefert eine ZIP-Datei (über 900 Dateien mehrere
  nummerierte). Bricht sie ab, nutze **Fortsetzen** / **Wiederholen** in der Download-Liste des
  Browsers. Safari entpackt ZIPs von selbst und braucht dafür zeitweise doppelt so viel Platz;
  abschalten unter **Safari → Einstellungen → Allgemein → „Sichere“ Dateien nach dem Laden
  öffnen**.
- Einzelne Dateien lassen sich in der Download-Liste des Browsers immer fortsetzen.
- **Viele kleine Dateien im Free-Plan:** Ein ZIP kostet etwa 0,6 ms Rechenzeit pro Datei, daher
  kann ein ZIP aus mehreren hundert kleinen Dateien im Free-Plan abbrechen. Setze es in der
  Download-Liste fort oder lade die Unterordner einzeln. Chrome, Edge und Workers Paid sind nicht
  betroffen.

Noch nicht getestet: ein echtes Free-Plan-Konto (getestet wurde ein Paid-Konto, begrenzt auf die
Rechenzeit des Free-Plans), eine 50-GB-Übertragung über Cloudflare, echtes Safari und Edge, das
Hineinziehen eines echten Ordners aus Finder oder Explorer, das Fortsetzen in der Download-Liste des
Browsers und ZIPs über 4 GiB in Windows Explorer, 7-Zip oder dem macOS-Archivierungsprogramm.

## 8. Wenn etwas schiefgeht

| Was du siehst                                                       | Was du tust                                                                                                                                                                                |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Das Deployment scheitert mit einem Fehler zu **R2** oder dem Bucket | Schritt 1 erledigen, dann **Workers & Pages → klappe → Deployments → Retry build** (oder den Deploy-Knopf erneut klicken, falls kein Projekt angelegt wurde).                              |
| Das Deployment scheitert bei **migrations** oder der Datenbank      | Den Build einmal wiederholen. Scheitert er erneut, die letzten 20 Zeilen des Build-Logs an deine Hilfe schicken oder ein Issue auf GitHub öffnen.                                          |
| **„Die Anmeldung ist nicht eingerichtet“**                          | Die Seite nennt, was fehlt: **OWNER_PASSWORD** oder **BETTER_AUTH_SECRET** unter **Variables and Secrets** (Abschnitt 5) als **Secret** anlegen und deployen.                              |
| **Es kommt kein Anmeldelink an**                                    | Im Spam-Ordner nachsehen und die Adresse prüfen. Im kostenlosen Tarif muss die Adresse bei Cloudflare bestätigt sein (Abschnitt 5). Bis dahin hilft **Mit dem Inhaber-Passwort anmelden**. |
| **Du hast dein eigenes Passwort vergessen**                         | Mit einem Anmeldelink oder dem Inhaber-Passwort anmelden und auf der Seite **Konto** ein neues festlegen (Abschnitt 5). Deine Ordner sind davon nicht betroffen.                           |
| **„Zu viele Versuche“**                                             | Falsche Passwörter oder Links wurden zu oft probiert. Eine Minute warten.                                                                                                                  |
| Ein Gast sieht **„Sie haben keinen Zugriff“**                       | Er ist mit einer Adresse angemeldet, mit der der Ordner nicht geteilt ist. Die Seite zeigt, mit welcher: Lade diese Adresse ein oder lass ihn das Konto wechseln.                          |
| Jemand mit einem Ordner-Link muss sich **anmelden**                 | Der Ordner ist geschlossen. Lade die Person ein oder schalte für diesen Ordner **Alle mit dem Link** ein (Abschnitt 3).                                                                    |
| Jemand sieht **„abgelaufen oder der Link ist falsch“**              | Im Dashboard prüfen, ob der Ordner abgelaufen ist, ob du einen neuen Link erzeugt hast und ob der ganze Link kopiert wurde.                                                                |
| **Tageskontingent aufgebraucht** / Cloudflare-Fehler **1027**       | Bis 00:00 UTC warten; Uploads laufen von selbst weiter. Neu laden hilft nicht. Siehe Abschnitt 6.                                                                                          |
| **„Dieser Transfer-Ordner ist voll“** / **„Der Speicher ist voll“** | Limit in den Einstellungen erhöhen, alte Ordner löschen oder unfertige Uploads auf der Ordnerseite abbrechen.                                                                              |
| Eine Datei zeigt **„gespeichert als Name (2).ext“**                 | Es gab schon eine andere Datei mit diesem Namen, deshalb bekam die neue eine Nummer. Nichts wurde überschrieben.                                                                           |
| Ein ZIP-Download bricht ab                                          | In der Download-Liste des Browsers fortsetzen oder die Unterordner einzeln laden (↓ neben jedem Ordner).                                                                                   |
| Cloudflare-Fehler **1102** oder eine andere Fehlerseite             | Einmal neu laden. Passiert es immer wieder, Fehlernummer und Uhrzeit notieren und melden.                                                                                                  |

**Updates:** Deine Kopie liegt in deinem GitHub-Konto, und jede Änderung dort wird automatisch
deployt. Updates des Klappe-Projekts kommen nicht von selbst dazu:
[UPDATE.de.md](UPDATE.de.md) zeigt, wie du sie holst.

**Klappe entfernen:** Worker löschen (**Workers & Pages → klappe → Settings → Delete**), Bucket
leeren und löschen (**R2 → klappe-files**), Datenbank löschen (**D1 → klappe-db → Settings**) und
optional das Repository in deinem GitHub-Konto.
