/** German dictionary (Sie-Form). Must have exactly the keys of en.ts (enforced by the type). */
import type { MessageKey } from './en'

export const de: Record<MessageKey, string> = {
  'error.BAD_REQUEST':
    'Bei dieser Anfrage stimmt etwas nicht. Bitte laden Sie die Seite neu und versuchen Sie es noch einmal.',
  'error.NOT_FOUND': 'Nicht gefunden.',
  'error.FORBIDDEN_ORIGIN':
    'Diese Anfrage kam von einer anderen Website und wurde blockiert.',
  'error.PAYLOAD_TOO_LARGE': 'Das ist zu groß zum Senden.',
  'error.RATE_LIMITED':
    'Zu viele Versuche. Bitte warten Sie ein paar Minuten und versuchen Sie es dann erneut.',
  'error.INTERNAL':
    'Auf dem Server ist etwas schiefgegangen. Bitte versuchen Sie es erneut.',
  'error.STORAGE_ERROR':
    'Der Speicherdienst hat nicht geantwortet. Neuer Versuch …',
  'error.DAILY_LIMIT':
    'Das kostenlose Tageskontingent der Datenbank ist aufgebraucht. Übertragungen laufen nach Mitternacht (UTC) automatisch weiter.',
  'error.ZIP_CHANGED':
    'Der Ordner hat sich seit Beginn des Downloads geändert. Bitte starten Sie den Download neu.',
  'error.UNAUTHORIZED': 'Bitte melden Sie sich erneut an.',
  'error.FORBIDDEN': 'Ihr Konto darf das nicht.',
  'error.AUTH_NOT_CONFIGURED':
    'Die Anmeldung ist noch nicht eingerichtet. Legen Sie das Secret BETTER_AUTH_SECRET (mindestens 32 Zeichen) im Cloudflare-Dashboard an.',
  'error.FEATURE_DISABLED': 'Das ist auf dieser Instanz ausgeschaltet.',
  'error.INVALID_TOKEN':
    'Dieser Anmeldelink wurde schon benutzt oder ist abgelaufen. Bitte fordern Sie einen neuen an.',
  'error.LOGIN_DISABLED':
    'Die Anmeldung ist noch nicht eingerichtet. Legen Sie das Secret OWNER_PASSWORD im Cloudflare-Dashboard an.',
  'error.INVALID_EMAIL_OR_PASSWORD':
    'E-Mail-Adresse oder Passwort ist nicht korrekt. Bitte versuchen Sie es erneut.',
  'error.PASSWORD_TOO_SHORT': 'Bitte verwenden Sie mindestens 8 Zeichen.',
  'error.PASSWORD_TOO_LONG': 'Bitte verwenden Sie höchstens 128 Zeichen.',
  'error.PASSWORD_ALREADY_SET':
    'Sie haben schon ein Passwort. Bitte laden Sie die Seite neu, um es zu ändern.',
  'error.OWNER_EMAIL_MISSING':
    'Für ein Passwort brauchen Sie zuerst eine E-Mail-Adresse. Legen Sie im Cloudflare-Dashboard die Variable OWNER_EMAIL an und melden Sie sich dann neu an.',
  'error.INVALID_PASSWORD': 'Das Passwort ist nicht korrekt.',
  'error.LINK_INVALID':
    'Dieser Transfer ist abgelaufen oder der Link ist falsch. Bitte fragen Sie die Person, die Ihnen den Link geschickt hat, nach einem neuen.',
  'error.INVALID_PATH':
    'Dieser Dateiname oder Ordnerpfad kann nicht gespeichert werden.',
  'error.FILE_TOO_LARGE': 'Diese Datei ist größer als das Maximum von {max}.',
  'error.QUOTA_FOLDER': 'Dieser Transfer-Ordner ist voll.',
  'error.QUOTA_INSTANCE': 'Der Speicher ist voll.',
  'error.UPLOAD_NOT_FOUND':
    'Dieser Upload wurde abgebrochen oder aufgeräumt. Er startet neu.',
  'error.UPLOAD_STORAGE_EXPIRED':
    'Dieser unfertige Upload war zu alt und muss neu starten.',
  'error.PART_OUT_OF_RANGE': 'Upload-Fehler (Teilnummer). Neuer Versuch …',
  'error.PART_SIZE_MISMATCH': 'Upload-Fehler (Teilgröße). Neuer Versuch …',
  'error.PART_HASH_MISMATCH': 'Daten kamen beschädigt an. Neuer Versuch …',
  'error.PARTS_MISSING': 'Einige Teile fehlen noch. Neuer Versuch …',
  'error.FILE_NOT_FOUND': 'Diese Datei ist nicht mehr verfügbar.',
  'error.FILE_NOT_YOURS':
    'Sie können nur Dateien löschen, die Sie in diesem Browser hochgeladen haben.',
  'error.ZIP_ARCHIVE_NOT_FOUND':
    'Dieser Download hat sich geändert. Bitte laden Sie die Seite neu.',
  'error.LOGO_INVALID': 'Bitte verwenden Sie ein PNG-, JPEG- oder WebP-Bild.',
  'error.LOGO_TOO_LARGE': 'Das Logo muss kleiner als 512 KB sein.',
  'error.NETWORK':
    'Verbindung unterbrochen. Es geht weiter, sobald Sie wieder online sind …',
  'error.FILE_CHANGED':
    'Diese Datei wurde nach der Auswahl auf Ihrem Rechner geändert. Bitte wählen Sie sie erneut aus.',
  'error.FILE_UNREADABLE':
    'Diese Datei konnte nicht von Ihrem Rechner gelesen werden.',
  'error.DISK_WRITE_FAILED':
    'In den gewählten Ordner konnte nicht geschrieben werden (Speicher voll oder keine Berechtigung).',
  'error.PERMISSION_DENIED':
    'Der Zugriff auf den gewählten Ordner wurde nicht erlaubt.',
  'error.UNKNOWN': 'Etwas ist schiefgegangen.',

  'app.name': 'Klappe',
  'app.skipToContent': 'Zum Inhalt springen',
  'app.footer': 'Klappe · privater Dateitransfer',

  'lang.en': 'EN',
  'lang.de': 'DE',
  'lang.enName': 'English',
  'lang.deName': 'Deutsch',
  'lang.switchLabel': 'Sprache',
  'lang.switchTo': 'Sprache: zu {language} wechseln',

  'nav.label': 'Hauptnavigation',
  'nav.dashboard': 'Ordner',
  'nav.settings': 'Einstellungen',
  'nav.account': 'Konto',
  'nav.logout': 'Abmelden',
  'nav.home': 'Startseite',
  'nav.menu': 'Menü',

  'common.cancel': 'Abbrechen',
  'common.close': 'Schließen',
  'common.copy': 'Kopieren',
  'common.copyLink': 'Link kopieren',
  'common.copied': 'Kopiert',
  'common.copyFailed':
    'Kopieren fehlgeschlagen. Bitte markieren und kopieren Sie den Text manuell.',
  'common.done': 'Fertig',
  'common.retry': 'Erneut versuchen',
  'common.save': 'Speichern',
  'common.saving': 'Wird gespeichert …',
  'common.apply': 'Übernehmen',
  'common.loading': 'Wird geladen …',
  'common.working': 'Einen Moment …',
  'common.ofTotal': '{done} von {total}',
  'common.showAll': 'Alle {count} anzeigen',

  'toast.saved': 'Einstellungen gespeichert.',
  'toast.saveFailed':
    'Speichern fehlgeschlagen. Bitte versuchen Sie es erneut.',
  'toast.nameSaved': 'Name gespeichert.',
  'toast.passwordSaved': 'Passwort gespeichert.',
  'toast.newLink':
    'Neuer Link erstellt. Der alte Link funktioniert nicht mehr.',
  'toast.folderDeleted': 'Ordner gelöscht.',
  'toast.fileDeleted': 'Datei gelöscht.',
  'toast.filesDeleted_one': '{count} Datei gelöscht.',
  'toast.filesDeleted_other': '{count} Dateien gelöscht.',
  'toast.expiryUpdated': 'Ablaufdatum geändert.',

  'format.perSecond': '{size}/s',
  'format.underMinute': 'weniger als eine Minute',
  'format.minutes': 'etwa {m} Min.',
  'format.hours': 'etwa {h} Std.',
  'format.hoursMinutes': 'etwa {h} Std. {m} Min.',
  'format.days': 'etwa {d} Tage',

  'expiry.days': '{days} Tage',
  'expiry.custom': 'Eigenes Datum …',
  'expiry.never': 'Nie',
  'expiry.date': 'Datum',
  'expiry.dateEcho': 'Läuft am {date} ab.',

  'landing.body':
    'Sie haben einen Link von {ownerName} erhalten? Öffnen Sie ihn direkt. Er führt Sie zu Ihrem Ordner.',
  'landing.login': 'Anmelden',
  'landing.title': 'Private Transfer-Ordner',
  'landing.bodyUnnamed':
    'Sie haben einen Transfer-Link erhalten? Öffnen Sie ihn direkt. Er führt Sie zu Ihrem Ordner.',

  'login.pageTitle': 'Anmelden',
  'login.title': 'Anmelden',
  'login.slate': 'Anmelden',
  'login.wrongPassword':
    'Das Passwort ist nicht korrekt. Bitte versuchen Sie es erneut.',
  'login.back': 'Zur Startseite',
  'login.subtitle': 'Melden Sie sich an, um Ihre Transfer-Ordner zu verwalten.',
  'login.password': 'Passwort',
  'login.passwordRequired': 'Bitte geben Sie das Passwort ein.',
  'login.email': 'E-Mail',
  'login.emailRequired': 'Bitte geben Sie Ihre E-Mail-Adresse ein.',
  'login.sendLink': 'Anmeldelink per E-Mail senden',
  'login.linkSending': 'Wird gesendet …',
  'login.linkSent':
    'Wenn es für {email} hier ein Konto gibt, ist ein Anmeldelink unterwegs.',
  'login.linkSentHint':
    'Er gilt 15 Minuten und nur einmal. Nichts angekommen? Sehen Sie im Spam-Ordner nach.',
  'login.linkAgain': 'Neuen Link anfordern',
  'login.linkConfirm':
    'Klicken Sie auf „Anmelden“, um die Anmeldung abzuschließen.',
  'login.recover': 'Mit dem Inhaber-Passwort anmelden',
  'login.ownerPassword': 'Inhaber-Passwort',
  'login.ownerPasswordHint':
    'Das Secret OWNER_PASSWORD aus dem Cloudflare-Dashboard.',
  'login.withEmail': 'Mit E-Mail anmelden',
  'login.submit': 'Anmelden',
  'login.signingIn': 'Anmeldung läuft …',
  'login.rateLimited':
    'Zu viele Versuche. Bitte versuchen Sie es in {minutes} Min. erneut.',
  'login.setupTitle': 'Die Anmeldung ist nicht eingerichtet',
  'login.setupStep1':
    'Öffnen Sie das Cloudflare-Dashboard und dort Workers & Pages → diesen Worker.',
  'login.setupStep2':
    'Legen Sie unter Settings → Variables and Secrets als Secret an und deployen Sie:',
  'login.setupOwnerPassword': 'eine lange Passphrase mit mindestens 12 Zeichen',
  'login.setupAuthSecret':
    'mindestens 32 zufällige Zeichen, zum Beispiel aus einem Passwort-Manager',
  'login.setupStep3': 'Laden Sie diese Seite neu und melden Sie sich an.',
  'login.setupSecure':
    'Bis dahin kann sich niemand anmelden. Bereits verschickte Links funktionieren weiter.',

  'dashboard.pageTitle': 'Ordner',
  'dashboard.title': 'Transfer-Ordner',
  'dashboard.newFolder': 'Neuer Ordner',
  'dashboard.usage': '{used} von {cap} belegt',
  'dashboard.usageStored': '{size} belegt',
  'dashboard.usageReserved': '{size} reserviert',
  'dashboard.usageCap': 'Limit {size}',
  'dashboard.instanceFull': 'Der Speicher ist zu {pct} voll.',
  'dashboard.instanceUsage': 'Belegter Speicher',
  'dashboard.folderCount_one': '{count} Ordner',
  'dashboard.folderCount_other': '{count} Ordner',
  'dashboard.tableCaption': 'Transfer-Ordner, zuletzt aktive zuerst',
  'dashboard.colName': 'Ordner',
  'dashboard.colSize': 'Größe',
  'dashboard.colActivity': 'Letzte Aktivität',
  'dashboard.colExpires': 'Läuft ab',
  'dashboard.colActions': 'Aktionen',
  'dashboard.updated': 'aktualisiert {date}',
  'dashboard.expiresIn_one': 'in {count} Tag',
  'dashboard.expiresIn_other': 'in {count} Tagen',
  'dashboard.never': 'Nie',
  'dashboard.expiresOn': 'Läuft am {date} ab',
  'dashboard.neverExpires': 'Läuft nie ab',
  'dashboard.percentFull': '{pct} voll',
  'dashboard.full': 'Voll',
  'dashboard.storedOf': '{size} von {quota}',
  'dashboard.files_one': '{count} Datei',
  'dashboard.files_other': '{count} Dateien',
  'dashboard.unfinished_one': '{count} unfertiger Upload',
  'dashboard.unfinished_other': '{count} unfertige Uploads',
  'dashboard.usageLabel': 'Belegter Speicher von {name}',
  'dashboard.expired': 'Abgelaufen',
  'dashboard.copyLinkFor': 'Link zu {name} kopieren',
  'dashboard.open': 'Öffnen',
  'dashboard.openFolder': '{name} öffnen',
  'dashboard.extend': 'Verlängern …',
  'dashboard.extendFor': '{name} verlängern',
  'dashboard.extendTitle': 'Ablauf von „{name}“',
  'dashboard.extendExpiredBody':
    'Dieser Ordner ist abgelaufen. Seine Dateien werden innerhalb weniger Stunden automatisch gelöscht, wenn Sie ihn jetzt nicht verlängern.',
  'dashboard.extendLabel': 'Neuer Ablauf',
  'dashboard.deleteFor': '{name} löschen',
  'dashboard.emptyTitle': 'Noch keine Transfer-Ordner',
  'dashboard.emptyBody': 'Legen Sie einen Ordner an und teilen Sie den Link.',

  'newFolder.title': 'Neuer Ordner',
  'newFolder.name': 'Name',
  'newFolder.namePlaceholder': 'z. B. Projekt X – Rohschnitt',
  'newFolder.nameHint': 'Alle mit dem Link sehen diesen Namen.',
  'newFolder.nameRequired': 'Bitte geben Sie einen Namen ein.',
  'newFolder.nameTooLong': 'Der Name darf höchstens 200 Zeichen lang sein.',
  'newFolder.expiry': 'Link läuft ab nach',
  'newFolder.dateRequired': 'Bitte wählen Sie ein Datum.',
  'newFolder.dateInPast': 'Bitte wählen Sie ein Datum in der Zukunft.',
  'newFolder.showSlug': 'Ordnernamen im Link anzeigen',
  'newFolder.showSlugHint':
    'Deaktivieren Sie die Option, um den Ordnernamen nicht im Link zu zeigen.',
  'newFolder.create': 'Ordner anlegen',
  'newFolder.creating': 'Wird angelegt …',
  'newFolder.createdTitle': 'Link bereit',
  'newFolder.createdBody':
    'Teilen Sie diesen Link zu „{name}“. Alle mit dem Link können in diesem Ordner Dateien hoch- und herunterladen.',
  'newFolder.linkLabel': 'Link zum Teilen',
  'newFolder.linkHint': 'Der Link ist bis {date} gültig.',
  'newFolder.linkHintNever': 'Der Link läuft nicht ab.',
  'newFolder.openFolder': 'Ordner öffnen',
  'newFolder.linkHelp': 'Prüfen Sie die Adresse unten, bevor Sie sie senden.',

  'settings.pageTitle': 'Einstellungen',
  'settings.title': 'Einstellungen',
  'settings.back': 'Zurück zur Übersicht',
  'settings.branding': 'Erscheinungsbild',
  'settings.brandingDesc': 'Das sehen alle, die Ihre Links öffnen.',
  'settings.displayName': 'Ihr Name',
  'settings.displayNameHint':
    'Erscheint oben auf jeder Seite und im Browser-Tab.',
  'settings.nameTooLong': 'Der Name darf höchstens 100 Zeichen lang sein.',
  'settings.accent': 'Akzentfarbe',
  'settings.accentPicker': 'Akzentfarbe auswählen',
  'settings.accentHint': 'Hex-Wert, zum Beispiel #b4532a.',
  'settings.accentInvalid': 'Bitte geben Sie eine Farbe wie #b4532a ein.',
  'settings.logo': 'Logo',
  'settings.logoCurrent': 'Aktuelles Logo',
  'settings.logoNone': 'Noch kein Logo.',
  'settings.logoUpload': 'Logo hochladen',
  'settings.logoReplace': 'Logo ersetzen',
  'settings.logoRemove': 'Entfernen',
  'settings.logoHint': 'PNG, JPEG oder WebP. Bis zu {max}.',
  'settings.defaults': 'Neue Ordner',
  'settings.defaultsDesc': 'Standards für neue Ordner.',
  'settings.defaultExpiry': 'Standard-Ablauf',
  'settings.defaultExpiryHint': 'Ist im Dialog „Neuer Ordner“ vorausgewählt.',
  'settings.expiryInvalid': 'Bitte wählen Sie zwischen 1 und 3650 Tagen.',
  'settings.defaultQuota': 'Speicherlimit pro Ordner',
  'settings.defaultQuotaHint': 'Gilt für Ordner, die ab jetzt angelegt werden.',
  'settings.sizeInvalid': 'Bitte geben Sie eine Größe über 0 ein.',
  'settings.instance': 'Speicher',
  'settings.storageDesc': 'Grenzen dieser Klappe-Instanz.',
  'settings.instanceCap': 'Gesamtes Speicherlimit',
  'settings.instanceCapHint':
    'Uploads stoppen, wenn alle Ordner zusammen diese Größe erreichen.',
  'settings.zipTimezone': 'Zeitzone für ZIP-Downloads',
  'settings.zipTimezoneHint':
    'Dateidaten in ZIP-Archiven verwenden diese Zeitzone.',
  'settings.timezoneInvalid':
    'Bitte geben Sie eine gültige Zeitzone ein, z. B. Europe/Berlin.',
  'settings.usageLine':
    '{used} gespeichert, {reserved} für unfertige Uploads reserviert, Limit {cap}',
  'settings.costTitle': 'Geschätzte Speicherkosten',
  'settings.costTotal': 'Belegter Speicher gesamt',
  'settings.costMonthly': 'Kosten pro Monat',
  'settings.costAbout': 'etwa {usd}',
  'settings.costAfterExpiry': 'Ohne ablaufende Ordner',
  'settings.costHint':
    'Das ist eine Schätzung: Cloudflare berechnet {price} pro GB, das einen Monat lang gespeichert ist; die ersten {free} GB sind kostenlos. Anfragen und andere Cloudflare-Kosten sind nicht enthalten, und die kostenlosen {free} GB teilen Sie sich mit allem anderen in Ihrem Cloudflare-Konto.',
  'settings.costPriceChange':
    'Der Preis steigt von {old} auf {new}: für neue R2-Abos am 1. Januar 2027, für ältere am 15. März 2027.',
  'settings.costPricing': 'R2-Preise',
  'settings.saved': 'Gespeichert.',
  'settings.unsaved': 'Ungespeicherte Änderungen',
  'settings.discard': 'Verwerfen',
  'settings.accentPreview': 'Vorschau',
  'settings.usageStored': 'Belegt',
  'settings.usageReserved': 'Für unfertige Uploads reserviert',
  'settings.usageLimit': 'Limit',
  'settings.usageFolders': 'Ordner',
  'settings.usageTitle': 'Aktuelle Nutzung',
  'settings.signIn': 'Anmeldung',
  'settings.signInDesc':
    'Wie sich Personen anmelden. Das Inhaber-Passwort funktioniert immer zusätzlich.',
  'settings.featureUnavailable': 'Nicht verfügbar',
  'settings.featureWorkersPaid':
    'Braucht den Tarif Workers Paid. Klappe kann Ihren Tarif nicht prüfen: Im kostenlosen Tarif kann die Anmeldung mit Passwort scheitern.',
  'feature.passwordSignIn': 'Anmelden mit E-Mail und Passwort',
  'feature.magicLink': 'Anmelden mit einem Link per E-Mail',
  'featureHint.passwordSignIn':
    'Alle legen ihr eigenes Passwort auf der Kontoseite fest.',
  'featureHint.magicLink':
    'Klappe schickt einen Link, der 15 Minuten und nur einmal gilt.',
  'featureUnavailable.EMAIL_BINDING_MISSING':
    'Diese Instanz hat kein E-Mail-Binding. Ergänzen Sie „send_email“ in wrangler.jsonc und deployen Sie erneut.',
  'featureUnavailable.EMAIL_FROM_MISSING':
    'E-Mail ist nicht eingerichtet. Legen Sie im Cloudflare-Dashboard die Variable EMAIL_FROM an; dafür brauchen Sie eine eigene Domain. Die Einrichtungsanleitung zeigt, wie es geht.',

  'account.title': 'Konto',
  'account.profile': 'Profil',
  'account.profileDesc': 'Ihr Name und die Adresse, mit der Sie sich anmelden.',
  'account.name': 'Name',
  'account.nameSave': 'Name speichern',
  'account.email': 'E-Mail',
  'account.emailNone': 'Noch keine E-Mail-Adresse',
  'account.emailHint':
    'Die Adresse des Inhabers steht im Cloudflare-Dashboard in der Variable OWNER_EMAIL. Eine Änderung gilt ab der nächsten Anmeldung.',
  'account.password': 'Passwort',
  'account.passwordDesc':
    'Legen Sie ein Passwort fest, um sich damit und mit Ihrer E-Mail-Adresse anzumelden.',
  'account.passwordDescChange':
    'Ein neues Passwort meldet Sie in allen anderen Browsern ab.',
  'account.currentPassword': 'Aktuelles Passwort',
  'account.currentRequired': 'Bitte geben Sie Ihr aktuelles Passwort ein.',
  'account.currentWrong': 'Das aktuelle Passwort ist nicht korrekt.',
  'account.forgot': 'Vergessen? Inhaber-Passwort verwenden',
  'account.useCurrent': 'Aktuelles Passwort verwenden',
  'account.newPassword': 'Neues Passwort',
  'account.newPasswordHint': 'Mindestens {min} Zeichen.',
  'account.repeatPassword': 'Neues Passwort wiederholen',
  'account.passwordMismatch':
    'Die beiden neuen Passwörter stimmen nicht überein.',
  'account.passwordSet': 'Passwort festlegen',
  'account.passwordChange': 'Passwort ändern',
  'account.sessions': 'Aktive Sitzungen',
  'account.sessionsDesc':
    'Browser, in denen Sie angemeldet sind. Eine Sitzung endet nach einem Jahr ohne Besuch.',
  'account.unknownDevice': 'Unbekannter Browser',
  'account.thisDevice': 'Dieser Browser',
  'account.sessionDates': 'Angemeldet am {since} · zuletzt benutzt am {used}',
  'account.signOutEverywhere': 'Überall abmelden',
  'account.signOutEverywhereTitle': 'Überall abmelden?',
  'account.signOutEverywhereBody':
    'Das beendet sofort alle Sitzungen, auch in diesem Browser.',

  'settings.version': 'Klappe {version}',
  'settings.whatsNew': 'Was ist neu?',

  'share.fileCount_one': '{count} Datei',
  'share.fileCount_other': '{count} Dateien',
  'share.expiresOn': 'verfügbar bis {date}',
  'share.expiresNever': 'ohne Ablaufdatum',
  'share.daysLeft_one': 'noch {count} Tag verfügbar',
  'share.daysLeft_other': 'noch {count} Tage verfügbar',
  'share.lastDay': 'nur noch heute verfügbar',
  'share.almostFull': 'fast voll',
  'share.leaveConfirm':
    'Es laufen noch Uploads. Wenn Sie die Seite verlassen, werden sie angehalten (Sie können sie später fortsetzen). Trotzdem verlassen?',
  'share.ownerFallback': 'die Person, die den Link geteilt hat',

  'ownerBar.label': 'Ordner-Funktionen',
  'ownerBar.badge': 'Sie',
  'ownerBar.expiry': 'Läuft ab',
  'ownerBar.expiresOn': 'Läuft ab am {date}',
  'ownerBar.expiresNever': 'Läuft nie ab',
  'ownerBar.expiryUpdated': 'Ablaufdatum geändert.',
  'ownerBar.more': 'Weitere Aktionen',
  'ownerBar.linkSettings': 'Link-Einstellungen',
  'ownerBar.linkSettingsItem': 'Link-Einstellungen …',
  'ownerBar.deleteFolderItem': 'Ordner löschen …',
  'ownerBar.newLinkHint':
    'Den Link durch einen neuen ersetzen. Der bisherige Link funktioniert dann nicht mehr.',
  'ownerBar.newLinkItem': 'Neuen Link erstellen …',
  'ownerBar.newLink': 'Neuer Link',
  'ownerBar.newLinkTitle': 'Neuen Link erstellen?',
  'ownerBar.newLinkBody':
    'Der bisherige Link funktioniert sofort nicht mehr, auch bereits verschickte Download-Links. Die Dateien bleiben erhalten.',
  'ownerBar.newLinkUploading':
    'Laufende Uploads auf dieser Seite werden angehalten und müssen über den neuen Link fortgesetzt werden.',
  'ownerBar.newLinkConfirm': 'Neuen Link erstellen',
  'ownerBar.deleteTitle': '„{name}“ löschen?',
  'ownerBar.deleteBody_one':
    'Der Ordner, sein Link und {count} Datei ({size}) werden endgültig gelöscht. Das lässt sich nicht rückgängig machen.',
  'ownerBar.deleteBody_other':
    'Der Ordner, sein Link und {count} Dateien ({size}) werden endgültig gelöscht. Das lässt sich nicht rückgängig machen.',
  'ownerBar.deleteConfirm': 'Ordner löschen',
  'ownerBar.reserved': '{size} für unfertige Uploads reserviert',
  'ownerBar.quotaFull': '{pct} von {total} belegt',

  'drop.title': 'Dateien an {ownerName} senden',
  'drop.titleOwner': 'Dateien zu diesem Ordner hinzufügen',
  'drop.release': 'Loslassen, um an {ownerName} zu senden',
  'drop.chooseFiles': 'Dateien auswählen',
  'drop.chooseFolder': 'Ordner auswählen',
  'drop.collecting': 'Auswahl wird gelesen …',
  'drop.nothingFound':
    'In dieser Auswahl wurden keine Dateien gefunden (leere Ordner und Systemdateien werden übersprungen).',
  'drop.readFailed':
    'Die Auswahl konnte nicht gelesen werden. Bitte versuchen Sie es über „Dateien auswählen“ oder „Ordner auswählen“.',
  'drop.unavailable':
    'Hochladen ist in diesem Browser nicht möglich. Bitte verwenden Sie eine aktuelle Version von Chrome, Edge, Firefox oder Safari.',
  'drop.body':
    'Ziehen Sie Dateien oder ganze Ordner hierher oder wählen Sie sie unten aus. Die Ordnerstruktur bleibt erhalten.',
  'drop.bodyTouch': 'Wählen Sie die Dateien aus, die Sie senden möchten.',
  'drop.strip': 'Weitere Dateien an {ownerName} senden.',
  'drop.stripOwner': 'Weitere Dateien hinzufügen.',
  'drop.stripDrop': 'Sie können sie auch einfach auf diese Seite ziehen.',
  'drop.releaseOwner': 'Loslassen, um Dateien hinzuzufügen',
  'drop.full':
    'Dieser Ordner ist voll. Bitte fragen Sie {ownerName} nach mehr Speicherplatz.',
  'drop.fullOwner':
    'Dieser Ordner ist voll. Löschen Sie Dateien, um Platz zu schaffen.',
  'drop.fullInstance':
    'Es ist kein Speicherplatz mehr frei. Bitte fragen Sie {ownerName} nach mehr Speicherplatz.',
  'drop.fullInstanceOwner':
    'Ihr Speicherlimit ist erreicht. Löschen Sie Dateien oder erhöhen Sie das Limit in den Einstellungen.',

  'attention.title_one': '{count} Datei wurde nicht fertig hochgeladen',
  'attention.title_other': '{count} Dateien wurden nicht fertig hochgeladen',
  'attention.body':
    'Es ist nichts verloren. Wählen Sie {names} erneut aus, dann werden nur die fehlenden Teile gesendet.',
  'attention.namesAnd': '{names} und {last}',
  'attention.quotedName': '„{name}“',
  'attention.namesMore': '{names} und {count} weitere',
  'attention.progress': '{done} von {total} empfangen',
  'attention.progressLabel': 'Bisher angekommen von {name}',
  'attention.lastActivity': 'zuletzt aktiv {date}',
  'attention.byOwner': 'von {ownerName}',
  'attention.byYou': 'von Ihnen',
  'attention.cancel': 'Verwerfen',
  'attention.cancelLabel': 'Unfertigen Upload von {name} verwerfen',

  'progress.titlePaused': 'Pausiert',
  'progress.filesDone': '{done} von {total} Dateien fertig',
  'progress.failed_one': '{count} fehlgeschlagen',
  'progress.failed_other': '{count} fehlgeschlagen',
  'progress.overallLabel': 'Fortschritt des Uploads',
  'progress.eta': 'noch {time}',
  'progress.pause': 'Anhalten',
  'progress.resume': 'Fortsetzen',
  'progress.clearFinished': 'Liste leeren',
  'progress.offline':
    'Sie sind offline. Der Upload geht automatisch weiter, sobald die Verbindung wieder steht.',
  'progress.keepOpen':
    'Bitte lassen Sie diese Seite geöffnet. Falls sie geschlossen wird, öffnen Sie den Link erneut und wählen Sie dieselben Dateien aus. Der Upload geht dort weiter, wo er aufgehört hat.',
  'progress.listLabel': 'Dateien in diesem Upload',
  'progress.fileLabel': 'Fortschritt von {name}',
  'progress.alreadyThere': '{size} lagen bereits auf dem Server',
  'progress.renamed': 'gespeichert als „{name}“',
  'progress.renamedHint':
    'Es gibt bereits eine andere Datei mit diesem Namen, deshalb wurde diese unter einem neuen Namen gespeichert. Nichts wurde überschrieben.',
  'progress.cancel': 'Abbrechen',
  'progress.cancelLabel': 'Upload von {name} abbrechen',
  'progress.discardRetry': 'Verwerfen und neu starten',
  'progress.status.queued': 'Wartet',
  'progress.status.hashing': 'Datei wird geprüft',
  'progress.status.hashingPct': 'Datei wird geprüft … {pct} %',
  'progress.status.uploading': 'Wird hochgeladen',
  'progress.status.resuming': 'Wird fortgesetzt',
  'progress.status.finishing': 'Wird abgeschlossen',
  'progress.status.done': 'Fertig',
  'progress.status.skipped': 'Bereits vorhanden',
  'progress.status.paused': 'Pausiert',
  'progress.status.retrying': 'Neuer Versuch …',
  'progress.status.error': 'Fehlgeschlagen',
  'progress.status.cancelled': 'Abgebrochen',
  'progress.titleActive_one': '{count} Datei wird gesendet',
  'progress.titleActive_other': '{count} Dateien werden gesendet',
  'progress.titleDone_one': 'Die Datei ist angekommen',
  'progress.titleDone_other': 'Alle {count} Dateien sind angekommen',
  'progress.titlePartial': '{done} von {total} Dateien sind angekommen',
  'progress.doneGuest':
    '{ownerName} sieht die Dateien jetzt. Sie können diese Seite schließen.',
  'progress.doneOwner': 'Alle mit dem Link sehen die Dateien jetzt.',
  'progress.nextStep.rename':
    'Benennen Sie die Datei um und senden Sie sie erneut.',
  'progress.nextStep.space':
    'Bitte fragen Sie {ownerName} nach mehr Speicherplatz.',
  'progress.nextStep.spaceOwner': 'Löschen Sie Dateien, um Platz zu schaffen.',
  'progress.status.offline': 'Offline. Geht automatisch weiter.',

  'ownerFiles.title': 'Für Sie geteilt',
  'ownerFiles.titleOwner': 'Von Ihnen',
  'ownerFiles.titleNamed': 'Von {ownerName}',

  'video.watchLabel': '{name} ansehen',
  'video.play': 'Abspielen',
  'video.pause': 'Pause',
  'video.mute': 'Ton aus',
  'video.unmute': 'Ton an',
  'video.fullscreen': 'Vollbild',
  'video.exitFullscreen': 'Vollbild beenden',
  'video.timeline': 'Position im Video',
  'video.unsupported':
    'Für diese Datei gibt es keine Vorschau. Bitte laden Sie sie stattdessen herunter.',
  'video.gone':
    'Dieses Video ist nicht mehr verfügbar. Die Datei wurde gelöscht oder Ihr Zugriff ist beendet.',
  'video.failed':
    'Das Video konnte nicht geladen werden. Prüfen Sie Ihre Verbindung und versuchen Sie es erneut.',

  'files.title': 'Dateien',
  'files.empty':
    'Noch keine Dateien. Ziehen Sie Dateien in das Feld oben, um sie zu senden.',
  'files.emptyReceived': 'Noch nichts erhalten.',
  'files.downloadAll': 'Alles herunterladen',
  'files.downloadZip': 'Als ZIP herunterladen',
  'files.expandAll': 'Alle aufklappen',
  'files.collapseAll': 'Alle zuklappen',
  'files.download': 'Herunterladen',
  'files.downloadLabel': '{name} herunterladen',
  'files.downloadFolder': 'Ordner herunterladen',
  'files.downloadFolderLabel': 'Ordner {name} herunterladen',
  'files.details': 'Details',
  'files.detailsLabel': 'Details zu {name}',
  'files.path': 'Pfad',
  'files.size': 'Größe',
  'files.bytes': '{count} Bytes',
  'files.uploadedAt': 'Hochgeladen',
  'files.modifiedAt': 'Zuletzt geändert',
  'files.uploadedBy': 'Von',
  'files.byYou': 'Sie',
  'files.byOwner': 'Person, die den Link geteilt hat',
  'files.byLink': 'Über den Link',
  'files.renamed': 'umbenannt',
  'files.renamedFrom': 'Hochgeladen als',
  'files.renamedHint':
    'Hochgeladen als „{name}“. Eine andere Datei hatte bereits diesen Namen, deshalb wurde diese umbenannt.',
  'files.copyChecksum': 'SHA-256 kopieren',
  'files.copyCrc': 'CRC-32 kopieren',
  'files.delete': 'Löschen',
  'files.deleteLabel': '{name} löschen',
  'files.deleteTitle': '„{name}“ löschen?',
  'files.deleteBody': '„{path}“ wird für alle mit dem Link endgültig gelöscht.',
  'files.deleteConfirm': 'Datei löschen',
  'files.deleteFolderLabel': 'Ordner {name} löschen',
  'files.deleteFolderBody_one':
    '{count} Datei ({size}) in „{path}“ wird für alle mit dem Link endgültig gelöscht.',
  'files.deleteFolderBody_other':
    '{count} Dateien ({size}) in „{path}“ werden für alle mit dem Link endgültig gelöscht.',
  'files.deleteFolderPartBody_one':
    '{count} Datei ({size}) in „{path}“ wird für alle mit dem Link endgültig gelöscht. Andere Dateien in diesem Ordner bleiben.',
  'files.deleteFolderPartBody_other':
    '{count} Dateien ({size}) in „{path}“ werden für alle mit dem Link endgültig gelöscht. Andere Dateien in diesem Ordner bleiben.',
  'files.deleteCount_one': '{count} Datei löschen',
  'files.deleteCount_other': '{count} Dateien löschen',
  'files.downloadAllSize': 'Alles herunterladen · {size}',
  'files.downloadHint':
    'Speichert die Ordner, wo Sie möchten, und überspringt vorhandene Dateien.',

  'download.activeTitle': 'Download nach „{target}“',
  'download.pausedTitle': 'Download angehalten',
  'download.doneTitle': 'Gespeichert in „{target}“',
  'download.errorsTitle': 'Download mit Fehlern beendet',
  'download.cancelledTitle': 'Download abgebrochen',
  'download.failedTitle': 'Download konnte nicht starten',
  'download.filesDone': '{done} von {total} Dateien',
  'download.alreadyThere_one': '{count} war bereits vollständig',
  'download.alreadyThere_other': '{count} waren bereits vollständig',
  'download.overallLabel': 'Fortschritt des Downloads',
  'download.checking': 'wird geprüft',
  'download.pickAgain': 'Ordner erneut wählen',
  'download.restart': 'Fortsetzen',
  'download.keepOpen':
    'Bitte lassen Sie diese Seite geöffnet. Bei einer Unterbrechung starten Sie denselben Download einfach erneut: Fertige Dateien werden übersprungen, angefangene fortgesetzt.',
  'download.leaveConfirm':
    'Es läuft noch ein Download. Trotzdem verlassen? Sie können ihn später fortsetzen.',
  'download.zipPreparing': 'Download wird vorbereitet …',
  'download.zipTitle': 'ZIP-Download',
  'download.zipSplitTitle': 'Download in {count} Teilen',
  'download.zipSingleBody':
    'Der Download sollte automatisch starten. Falls nicht, nutzen Sie den Link unten.',
  'download.zipSplitBody':
    'Dieser Ordner enthält zu viele Dateien für ein einzelnes Archiv und wurde deshalb in Teile aufgeteilt. Bitte laden Sie jeden Teil herunter.',
  'download.zipPart': 'Teil {index} von {count}',
  'download.zipRefreshed':
    'Der Ordner hat sich geändert. Die Download-Links wurden aktualisiert.',
  'download.zipResumeTip':
    'Wird ein Download unterbrochen, können Sie ihn in der Download-Liste Ihres Browsers fortsetzen.',
  'download.safariTip':
    'Tipp für große Downloads in Safari: Schalten Sie in den Safari-Einstellungen „Sichere Dateien nach dem Laden öffnen“ aus, sonst wird das ZIP automatisch entpackt und braucht doppelt so viel Speicherplatz.',

  'expired.pageTitle': 'Link nicht verfügbar',

  'expired.slate': 'Link nicht verfügbar',
  'expired.title': 'Dieser Transfer ist abgelaufen oder der Link ist falsch',
  'expired.askOwner':
    'Bitte prüfen Sie den Link oder fragen Sie die Person, die ihn Ihnen geschickt hat, nach einem neuen.',
  'expired.askOwnerNamed':
    'Bitte prüfen Sie den Link oder fragen Sie bei {ownerName} nach einem neuen.',
  'expired.rateLimited':
    'Zu viele Versuche von Ihrer Verbindung. Bitte versuchen Sie es in ein paar Minuten erneut.',

  'notFound.pageTitle': 'Seite nicht gefunden',
  'notFound.title': 'Seite nicht gefunden',
  'notFound.body': 'Unter dieser Adresse gibt es nichts.',
  'notFound.home': 'Zur Startseite'
}
