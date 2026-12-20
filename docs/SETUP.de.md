# Klappe einrichten

Für die Person, die Klappe jeden Tag benutzt; Entwicklerwissen ist nicht nötig. Es dauert etwa
20 Minuten. Am Ende hast du deine eigene Transfer-Seite, dein Passwort und einen ersten
Ordner-Link zum Teilen. English: [SETUP.md](SETUP.md)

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
   `klappe-files`). Der Projektname wird Teil deiner Web-Adresse. Bei **OWNER_PASSWORD** wählst du
   dein Passwort: eine lange Passphrase mit mindestens 12 Zeichen, zum Beispiel vier
   zufällige Wörter. Speichere es in deinem Passwort-Manager. Es ist das einzige Passwort in Klappe,
   und wer es kennt, kann alle Ordner sehen und löschen.
4. Klicke auf **Create and deploy** und warte 2 bis 5 Minuten, bis das Build-Log meldet, dass es
   fertig ist.
5. Suche gegen Ende des Build-Logs die Zeile **`[r2-lifecycle] done.`** Fehlt sie, stelle die Regel
   einmal von Hand ein: **R2 → klappe-files → Settings → Object lifecycle rules**, die Regel
   **„Abort incomplete multipart uploads“** bearbeiten und auf **30 Tage** setzen. Sonst verwirft
   Cloudflare einen unfertigen großen Upload 7 Tage nach seinem _Start_, auch wenn noch jemand hochlädt.

## 3. Anmelden und den ersten Link schicken

1. Unter **Workers & Pages → klappe** steht deine Adresse, zum Beispiel
   `https://klappe.dein-name.workers.dev`. Öffne sie mit **/admin** am Ende, gib dein Passwort ein
   und setze ein Lesezeichen. Du bleibst in diesem Browser 30 Tage angemeldet. Wer den Link hat, braucht nie ein Passwort.
2. Optional: Unter **Einstellungen** legst du deinen Namen, Logo und Akzentfarbe fest (alle mit dem Link sehen sie auf jeder geteilten Seite), dazu die Standard-Laufzeit und die Speicherlimits.
3. Klicke auf **Neuer Ordner**, gib einen Namen ein, den alle mit dem Link wiedererkennen (zum Beispiel
   „Müller Imagefilm – Rohmaterial“), wähle, wie lange der Link gilt (7, 30 oder 90 Tage, ein Datum
   oder unbegrenzt), und klicke auf **Ordner anlegen**. Kopiere den Link und schicke ihn an alle, die ihn brauchen.

Der Link sieht so aus: `https://…/mueller-imagefilm-rohmaterial-k7p2xq9mfa3d`. Die 12 Zeichen am
Ende sind der Schlüssel: Wer den Link hat, kann in den Ordner hochladen und daraus herunterladen.

**Wer den Link hat**, sieht deinen Namen und dein Logo, den Ordnernamen, die vorhandenen Dateien und
**Alles herunterladen**. Kamerakarten oder Ordner lassen sich auf die Seite ziehen (oder über
**Dateien auswählen** / **Ordner auswählen** hinzufügen), und die Ordnerstruktur bleibt erhalten.
Dateien, die du hochlädst, erscheinen unter deinem Namen. Selbst hochgeladene Dateien lassen sich
wieder löschen: neben der Datei auf **ⓘ** klicken, dann auf **Datei löschen**, oder bei einem
Ordner auf den Papierkorb. Das geht nur in dem Browser, aus dem die Dateien kamen, solange dessen
Cookies erhalten bleiben. Du kannst jede Datei und jeden Ordner löschen.

**Videos ansehen:** Ein Klick auf den Namen spielt das Video ab, ohne es vorher herunterzuladen. Was
läuft, hängt vom Browser ab: H.264 in MP4 oder MOV geht überall, ProRes oder DNxHR muss man meist herunterladen.

**Unterbrochene Uploads** (Laptop zugeklappt, WLAN weg, Browser neu gestartet) erscheinen als
„N Dateien wurden nicht fertig hochgeladen“. Wer dieselben Dateien noch einmal auswählt oder
hineinzieht, in jedem Browser, schickt nur die fehlenden Teile.

**Öffnest du einen Ordner-Link angemeldet**, erscheint oben eine Leiste: Laufzeit ändern, belegten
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

## 5. Passwort ändern

**Workers & Pages → klappe → Settings → Variables and Secrets**, **OWNER_PASSWORD** bearbeiten,
speichern und deployen. Damit werden alle Browser abgemeldet; das ist auch der richtige Schritt,
wenn jemand anderes das Passwort kennen könnte. Ordner-Links bleiben gleich.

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
  100.000 Anfragen. Ist es aufgebraucht, pausiert die ganze Seite mit einer Meldung bis Mitternacht
  UTC; laufende Uploads warten und machen dann von selbst weiter. Einen Ordner mit 10.000 Dateien
  von Hand zu löschen braucht etwa 40 % eines Tageskontingents; lässt du ihn ablaufen, verteilt
  sich die Arbeit. Brauchst du regelmäßig mehr, wechsle zu **Workers Paid** (5 $ im Monat,
  Workers & Pages → Plans).
- Einzelne Dateien dürfen bis etwa **879 GB** groß sein, soweit Ordner- und Gesamtlimit es
  erlauben.
- **Anmeldeversuche** sind auf etwa 10 falsche Passwörter pro Minute und Netzwerk begrenzt.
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

| Was du siehst                                                       | Was du tust                                                                                                                                                   |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Das Deployment scheitert mit einem Fehler zu **R2** oder dem Bucket | Schritt 1 erledigen, dann **Workers & Pages → klappe → Deployments → Retry build** (oder den Deploy-Knopf erneut klicken, falls kein Projekt angelegt wurde). |
| Das Deployment scheitert bei **migrations** oder der Datenbank      | Den Build einmal wiederholen. Scheitert er erneut, die letzten 20 Zeilen des Build-Logs an deine Hilfe schicken oder ein Issue auf GitHub öffnen.             |
| **„Die Anmeldung ist noch nicht eingerichtet“**                     | Das Passwort fehlt: **OWNER_PASSWORD** wie in Schritt 5 als **Secret** anlegen (**Add** statt bearbeiten).                                                    |
| **„Zu viele Versuche“**                                             | Falsche Passwörter oder Links wurden zu oft probiert. 15 Minuten warten.                                                                                      |
| Jemand sieht **„abgelaufen oder der Link ist falsch“**              | Im Dashboard prüfen, ob der Ordner abgelaufen ist, ob du einen neuen Link erzeugt hast und ob der ganze Link kopiert wurde.                                   |
| **Tageskontingent aufgebraucht** / Cloudflare-Fehler **1027**       | Bis 00:00 UTC warten; Uploads laufen von selbst weiter. Neu laden hilft nicht. Siehe Abschnitt 6.                                                             |
| **„Dieser Transfer-Ordner ist voll“** / **„Der Speicher ist voll“** | Limit in den Einstellungen erhöhen, alte Ordner löschen oder unfertige Uploads auf der Ordnerseite abbrechen.                                                 |
| Eine Datei zeigt **„gespeichert als Name (2).ext“**                 | Es gab schon eine andere Datei mit diesem Namen, deshalb bekam die neue eine Nummer. Nichts wurde überschrieben.                                              |
| Ein ZIP-Download bricht ab                                          | In der Download-Liste des Browsers fortsetzen oder die Unterordner einzeln laden (↓ neben jedem Ordner).                                                      |
| Cloudflare-Fehler **1102** oder eine andere Fehlerseite             | Einmal neu laden. Passiert es immer wieder, Fehlernummer und Uhrzeit notieren und melden.                                                                     |

**Updates:** Deine Kopie liegt in deinem GitHub-Konto, und jede Änderung dort wird automatisch
deployt. Updates des Klappe-Projekts kommen nicht von selbst dazu:
[UPDATE.de.md](UPDATE.de.md) zeigt, wie du sie holst.

**Klappe entfernen:** Worker löschen (**Workers & Pages → klappe → Settings → Delete**), Bucket
leeren und löschen (**R2 → klappe-files**), Datenbank löschen (**D1 → klappe-db → Settings**) und
optional das Repository in deinem GitHub-Konto.
