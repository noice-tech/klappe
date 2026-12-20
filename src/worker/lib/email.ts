/**
 * Email through Cloudflare Email Service (`send_email` binding), as plain text and HTML in English and
 * German. Sending needs a domain set up for it, so everything must keep working without email.
 */
import type { FeatureUnavailableReason } from '../../shared/features'
import type { TeamRole } from '../../shared/roles'
import type { Env } from '../env'

export type EmailLocale = 'en' | 'de'

export interface EmailContent {
  subject: string
  text: string
  html: string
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

/** One paragraph, one button and the small print; the text version carries the same. */
function layout(
  locale: EmailLocale,
  message: {
    subject: string
    intro: string
    button: string
    url: string
    note: string
  }
): EmailContent {
  const { subject, intro, button, url, note } = message

  return {
    subject,
    text: `${intro}\n\n${url}\n\n${note}\n`,
    html: `<!doctype html>
<html lang="${locale}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:32px 16px;background:#f6f5f3;color:#1c1a17;font:16px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif">
<div style="max-width:480px;margin:0 auto;padding:32px;background:#ffffff;border-radius:8px">
<p style="margin:0 0 24px">${escapeHtml(intro)}</p>
<p style="margin:0 0 24px"><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 20px;background:#1c1a17;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600">${escapeHtml(button)}</a></p>
<p style="margin:0;color:#6b665e;font-size:14px">${escapeHtml(note)}</p>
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
