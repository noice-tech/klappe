/**
 * Email through Cloudflare Email Service (`send_email` binding), as plain text and HTML in English and
 * German. Sending needs a domain set up for it, so everything must keep working without email.
 */
import type { UploaderDto } from '../../shared/api'
import type { FeatureUnavailableReason } from '../../shared/features'
import type { TeamRole } from '../../shared/roles'
import type { Env } from '../env'

export type EmailLocale = 'en' | 'de'

export interface EmailContent {
  subject: string
  text: string
  html: string
  headers?: Record<string, string>
}

/** null when this instance can send email. */
export function emailUnavailable(env: Env): FeatureUnavailableReason | null {
  if (!env.EMAIL) {
    return 'EMAIL_BINDING_MISSING'
  }

  return env.EMAIL_FROM?.trim() ? null : 'EMAIL_FROM_MISSING'
}

/** `senderName` is the instance's display name. Throws when Cloudflare refuses the message. */
export async function sendEmail(
  env: Env,
  to: string,
  senderName: string,
  content: EmailContent
): Promise<void> {
  const unavailable = emailUnavailable(env)

  if (unavailable) {
    throw new Error(unavailable)
  }

  await env.EMAIL!.send({
    to,
    from: {
      email: env.EMAIL_FROM!.trim(),
      name: oneLine(senderName) || 'Klappe'
    },
    ...content
  })
}

/** The app's language when it sent one, else the browser's. */
export function emailLocale(chosen: unknown, headers?: Headers): EmailLocale {
  const language =
    typeof chosen === 'string'
      ? chosen
      : (headers?.get('accept-language') ?? '')

  return language.trim().toLowerCase().startsWith('de') ? 'de' : 'en'
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!
  )

/** Paragraphs, a list, one button and the small print; the text version carries the same. */
function layout(
  locale: EmailLocale,
  message: {
    subject: string
    intro: string
    button: string
    url: string
    note: string
    /** Between the intro and the button. */
    details?: string[]
    list?: string[]
    noteLink?: { label: string; url: string }
  }
): EmailContent {
  const { subject, intro, button, url, note, noteLink } = message
  const { details = [], list = [] } = message

  const items = list.map(
    (item) =>
      `<li style="margin:0 0 4px;overflow-wrap:anywhere">${escapeHtml(item)}</li>`
  )

  const text = [
    intro,
    ...details,
    ...(list.length > 0 ? [list.map((item) => `- ${item}`).join('\n')] : []),
    url,
    noteLink ? `${note}\n${noteLink.label}: ${noteLink.url}` : note
  ]

  return {
    subject,
    text: `${text.join('\n\n')}\n`,
    html: `<!doctype html>
<html lang="${locale}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:32px 16px;background:#f6f5f3;color:#1c1a17;font:16px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif">
<div style="max-width:480px;margin:0 auto;padding:32px;background:#ffffff;border-radius:8px">
${[intro, ...details].map((p) => `<p style="margin:0 0 24px">${escapeHtml(p)}</p>`).join('\n')}
${items.length > 0 ? `<ul style="margin:0 0 24px;padding:0 0 0 20px;font-size:14px">${items.join('')}</ul>\n` : ''}<p style="margin:0 0 24px"><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 20px;background:#1c1a17;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600">${escapeHtml(button)}</a></p>
<p style="margin:0;color:#6b665e;font-size:14px">${escapeHtml(note)}${noteLink ? ` <a href="${escapeHtml(noteLink.url)}" style="color:#6b665e">${escapeHtml(noteLink.label)}</a>` : ''}</p>
</div>
</body>
</html>`
  }
}

export function signInEmail(
  locale: EmailLocale,
  instance: string,
  url: string
): EmailContent {
  const name = oneLine(instance) || 'Klappe'

  return layout(
    locale,
    locale === 'de'
      ? {
          subject: `Ihr Anmeldelink für ${name}`,
          intro: `Mit diesem Link melden Sie sich bei ${name} an. Er gilt 15 Minuten und nur einmal.`,
          button: 'Anmelden',
          url,
          note: 'Sie haben keinen Link angefordert? Dann können Sie diese E-Mail ignorieren.'
        }
      : {
          subject: `Your sign-in link for ${name}`,
          intro: `Use this link to sign in to ${name}. It works once, for 15 minutes.`,
          button: 'Sign in',
          url,
          note: 'Didn’t ask for this link? You can ignore this email.'
        }
  )
}

/** Names only the instance, never who pressed the button: guests do not learn who is on the team. */
export function inviteEmail(
  locale: EmailLocale,
  instance: string,
  to: { person: string; folder: string },
  url: string
): EmailContent {
  const from = oneLine(instance)

  const { person, folder } = {
    person: oneLine(to.person),
    folder: oneLine(to.folder)
  }

  return layout(
    locale,
    locale === 'de'
      ? {
          subject: from
            ? `${from} hat den Ordner „${folder}“ mit Ihnen geteilt`
            : `Der Ordner „${folder}“ wurde mit Ihnen geteilt`,
          intro: `Guten Tag, ${person}! ${from ? `${from} hat den Ordner „${folder}“ mit Ihnen geteilt.` : `Der Ordner „${folder}“ wurde mit Ihnen geteilt.`} Mit diesem Link melden Sie sich an und öffnen ihn. Er gilt 7 Tage und nur einmal.`,
          button: 'Ordner öffnen',
          url,
          note: 'Sie haben das nicht erwartet? Dann können Sie diese E-Mail ignorieren.'
        }
      : {
          subject: from
            ? `${from} shared the folder “${folder}” with you`
            : `The folder “${folder}” was shared with you`,
          intro: `Hi ${person}, ${from ? `${from} shared the folder “${folder}” with you.` : `the folder “${folder}” was shared with you.`} This link signs you in and opens it. It works once, for 7 days.`,
          button: 'Open the folder',
          url,
          note: 'Weren’t expecting this? You can ignore this email.'
        }
  )
}

/** Names only the instance, like `inviteEmail`. */
export function teamInviteEmail(
  locale: EmailLocale,
  instance: string,
  to: { person: string; role: TeamRole },
  url: string
): EmailContent {
  const name = oneLine(instance) || 'Klappe'
  const person = oneLine(to.person)
  const owner = to.role === 'owner'

  return layout(
    locale,
    locale === 'de'
      ? {
          subject: `Einladung ins Team von ${name}`,
          intro: `Guten Tag, ${person}! Sie sind eingeladen, bei ${name} ${owner ? 'als Inhaber' : 'im Team'} mitzuarbeiten. ${owner ? 'Sie verwalten dann alle Ordner, das Team und die Einstellungen.' : 'Sie können dann alle Ordner öffnen und verwalten.'} Der Link gilt 7 Tage und nur einmal.`,
          button: 'Einladung annehmen',
          url,
          note: 'Sie haben das nicht erwartet? Dann können Sie diese E-Mail ignorieren.'
        }
      : {
          subject: `Join the team of ${name}`,
          intro: `Hi ${person}, you are invited to join ${name} as ${owner ? 'an owner' : 'a team member'}. You can then ${owner ? 'manage every folder, the team and the settings' : 'open and manage every folder'}. This link works once, for 7 days.`,
          button: 'Accept the invite',
          url,
          note: 'Weren’t expecting this? You can ignore this email.'
        }
  )
}

const SIZE_UNITS = ['B', 'kB', 'MB', 'GB', 'TB', 'PB'] as const

/** Decimal units, as in the app. */
function formatSize(locale: EmailLocale, bytes: number): string {
  const unit = Math.min(
    SIZE_UNITS.length - 1,
    Math.floor(Math.log10(Math.max(1, bytes)) / 3)
  )

  const value = new Intl.NumberFormat(locale, {
    maximumSignificantDigits: 3
  }).format(bytes / 1000 ** unit)

  return `${value} ${SIZE_UNITS[unit]}`
}

const newFilesText = {
  en: {
    files: (n: string, one: boolean) => `${n} ${one ? 'file' : 'files'}`,
    arrived: (n: string, one: boolean) =>
      `${n} new ${one ? 'file' : 'files'} arrived`,
    sent: (who: string, files: string) => `${who} sent ${files}`,
    uploaded: (who: string, files: string) => `${who} uploaded ${files}`,
    link: 'Someone with the link',
    unverified: (name: string) =>
      `They typed in the name “${name}”. It is not verified.`,
    folder: (folder: string, size: string) =>
      `Folder: “${folder}”. Total size: ${size}.`,
    more: (n: string) => `and ${n} more`,
    button: 'Open the folder',
    note: 'You get this email because the folder is shared with you or you are on the team.',
    unsubscribe: 'Turn off emails for this folder'
  },
  de: {
    files: (n: string, one: boolean) => `${n} ${one ? 'Datei' : 'Dateien'}`,
    arrived: (n: string, one: boolean) =>
      one ? `${n} neue Datei ist da` : `${n} neue Dateien sind da`,
    sent: (who: string, files: string) => `${who} hat ${files} geschickt`,
    uploaded: (who: string, files: string) => `${who} hat ${files} hochgeladen`,
    link: 'Jemand mit dem Link',
    unverified: (name: string) =>
      `Eingegebener Name: „${name}“. Er ist nicht überprüft.`,
    folder: (folder: string, size: string) =>
      `Ordner: „${folder}“. Gesamtgröße: ${size}.`,
    more: (n: string) => `und ${n} weitere`,
    button: 'Ordner öffnen',
    note: 'Sie erhalten diese E-Mail, weil der Ordner mit Ihnen geteilt ist oder Sie zum Team gehören.',
    unsubscribe: 'E-Mails für diesen Ordner ausschalten'
  }
}

/** `by` is what the recipient may know about the uploader (toUploaderDto). */
export function newFilesEmail(
  locale: EmailLocale,
  message: {
    by: UploaderDto
    toTeam: boolean
    folder: string
    count: number
    bytes: number
    /** The first ones. */
    paths: string[]
    url: string
    unsubscribeUrl: string
    /** For the mail provider's own button (RFC 8058). */
    oneClickUrl: string
  }
): EmailContent {
  const { by, count, paths } = message
  const say = newFilesText[locale]
  const number = new Intl.NumberFormat(locale)
  const files = say.files(number.format(count), count === 1)
  const folder = oneLine(message.folder)
  const name = by.name && oneLine(by.name)

  const what =
    by.kind === 'link'
      ? say.uploaded(say.link, files)
      : !name
        ? say.arrived(number.format(count), count === 1)
        : by.kind === 'team' && !message.toTeam
          ? say.sent(name, files)
          : say.uploaded(name, files)

  return {
    ...layout(locale, {
      subject: `${folder}: ${what}`,
      intro: `${what}.`,
      details: [
        ...(by.kind === 'link' && name ? [say.unverified(name)] : []),
        say.folder(folder, formatSize(locale, message.bytes))
      ],
      list: [
        ...paths.map(oneLine),
        ...(count > paths.length
          ? [say.more(number.format(count - paths.length))]
          : [])
      ],
      button: say.button,
      url: message.url,
      note: say.note,
      noteLink: { label: say.unsubscribe, url: message.unsubscribeUrl }
    }),
    headers: {
      'List-Unsubscribe': `<${message.oneClickUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      'Auto-Submitted': 'auto-generated'
    }
  }
}
