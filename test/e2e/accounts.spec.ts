/**
 * Signing in, as one story per test:
 *  1. With email: an unknown address gets nothing and reads the same answer, the owner signs in with an
 *     emailed link (opening it uses nothing up), switches password sign-in on, sets and changes a
 *     password, is still signed in after a browser restart, and signs out everywhere.
 *  2. Without email: the owner password form comes first and Settings says why links are unavailable.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { emailAfter, runSql, sentEmails } from './helpers/dev'
import { ownerEmail, ownerPassword } from './helpers/env'
import { contextOptionsFor, expect, test } from './helpers/test'
import { loginViaUi, submitOwnerPassword } from './helpers/ui'

const DAY = 86_400

test.describe('accounts', () => {
  test('email: link, password, browser restart, sign out everywhere', async ({
    newContext,
    browser,
    base,
    clientIp
  }) => {
    test.setTimeout(180_000)
    const email = ownerEmail()
    await runSql(base, "DELETE FROM account WHERE user_id = 'owner'")
    const profile = await mkdtemp(path.join(tmpdir(), 'klappe-e2e-'))

    const launch = () =>
      browser
        .browserType()
        .launchPersistentContext(profile, contextOptionsFor(base, clientIp))

    let context = await launch()

    try {
      let page = await context.newPage()
      await page.goto('/admin/settings')
      await page.waitForURL((u) => u.pathname === '/admin/login')
      const before = (await sentEmails(base)).map((m) => m.messageId)
      await page.getByTestId('login-send-link').click()
      await expect(page.getByTestId('login-error')).toBeVisible()
      await page.getByTestId('login-email').fill('nobody@example.com')
      await page.getByTestId('login-send-link').click()
      const sent = page.getByTestId('login-link-sent')
      await expect(sent).toContainText('nobody@example.com')

      const unknownAnswer = (await sent.innerText()).replace(
        'nobody@example.com',
        email
      )

      await page.getByRole('button', { name: 'Get a new link' }).click()

      const mail = await emailAfter(base, email, async () => {
        await page.getByTestId('login-email').fill(email)
        await page.keyboard.press('Enter')
        await expect(sent).toContainText(email)
      })

      expect(await sent.innerText()).toBe(unknownAnswer)
      expect(mail.subject).toContain('sign-in link')
      expect(
        (await sentEmails(base)).filter((m) => !before.includes(m.messageId))
      ).toHaveLength(1)

      const scanner = await (await newContext()).newPage()
      await scanner.goto(mail.link)
      await expect(scanner.getByTestId('link-sign-in')).toBeVisible()
      expect((await scanner.context().cookies()).length).toBe(0)

      await page.goto(mail.link)
      await page.getByTestId('link-sign-in').click()
      await page.waitForURL((u) => u.pathname === '/admin/settings')
      expect(page.url()).not.toContain('token')

      await scanner.getByTestId('link-sign-in').click()
      await expect(scanner.getByTestId('login-error')).toContainText(
        'already used'
      )

      for (const next of ['//evil.example', '/%09/evil.example', '/%5Cevil']) {
        await page.goto(`/admin/login?next=${next}`)
        await page.waitForURL((u) => u.pathname === '/admin')
        expect(new URL(page.url()).origin).toBe(new URL(base).origin)
      }

      await page.goto('/account')
      await expect(page.getByTestId('account-email')).toHaveText(email)
      await expect(page.getByTestId('account-session').first()).toBeVisible()
      await expect(page.getByTestId('account-password-form')).toHaveCount(0)

      await page.goto('/admin/settings')
      const switches = page.getByTestId('feature-passwordSignIn')
      await expect(switches).toContainText('Workers Paid')
      await switches.getByRole('checkbox').check()
      await page.getByTestId('settings-save').click()
      await expect(page.getByText('Settings saved.')).toBeVisible()

      await page.getByRole('link', { name: 'Account' }).click()
      const form = page.getByTestId('account-password-form')
      await expect(form.getByTestId('account-current-password')).toHaveCount(0)
      await form.getByTestId('account-new-password').fill('first password')
      await form.getByTestId('account-repeat-password').fill('frist password')
      await form.getByTestId('account-password-save').click()
      await expect(form.getByRole('alert')).toContainText('not the same')
      await form.getByTestId('account-repeat-password').fill('first password')
      await form.getByTestId('account-password-save').click()
      await expect(form.getByTestId('account-current-password')).toBeVisible()

      await form.getByTestId('account-current-password').fill('wrong password')
      await form.getByTestId('account-new-password').fill('second password')
      await form.getByTestId('account-repeat-password').fill('second password')
      await form.getByTestId('account-password-save').click()
      await expect(form.getByRole('alert')).toContainText('current password')
      await form.getByTestId('account-current-password').fill('first password')
      await form.getByTestId('account-password-save').click()
      await expect(page.getByText('Password saved.').last()).toBeVisible()
      await expect(page.getByTestId('account-session')).toHaveCount(1)

      await form.getByTestId('account-password-recover').click()
      await expect(form.getByTestId('account-current-password')).toHaveCount(0)
      const recovery = form.getByTestId('account-owner-password')
      await expect(recovery).toBeFocused()
      await recovery.fill('not the password')
      await form.getByTestId('account-new-password').fill('third password')
      await form.getByTestId('account-repeat-password').fill('third password')
      await form.getByTestId('account-password-save').click()
      await expect(form.getByRole('alert')).toContainText('not correct')
      await recovery.fill(ownerPassword())
      await form.getByTestId('account-password-save').click()
      await expect(form.getByTestId('account-current-password')).toBeVisible()
      await expect(page.getByTestId('account-session')).toHaveCount(1)

      const other = await (await newContext()).newPage()
      await other.goto('/admin/login')
      await other.getByTestId('login-email').fill(email)
      await other.getByTestId('login-account-password').fill('first password')
      await other.getByTestId('login-email-submit').click()
      await expect(other.getByTestId('login-error')).toContainText(
        'Email or password is not correct'
      )
      await other.getByTestId('login-account-password').fill('third password')
      await other.keyboard.press('Enter')
      await other.waitForURL((u) => u.pathname === '/admin')
      await expect(other.getByTestId('new-folder-button').first()).toBeVisible()

      const [cookie] = await context.cookies()
      expect(cookie!.expires).toBeGreaterThan(Date.now() / 1000 + 364 * DAY)
      await context.close()
      context = await launch()
      page = await context.newPage()
      await page.goto('/account')
      await expect(page.getByTestId('account-session')).toHaveCount(2)

      const name = page.getByTestId('account-name')
      const original = await name.inputValue()
      await name.fill('Mara')
      await page.getByTestId('account-name-save').click()
      await expect(page.getByText('Name saved.')).toBeVisible()
      await page.reload()
      await expect(name).toHaveValue('Mara')
      await name.fill(original)
      await page.getByTestId('account-name-save').click()
      await expect(page.getByText('Name saved.')).toBeVisible()

      await page.getByTestId('sign-out-everywhere').click()
      await page.getByTestId('confirm-ok').click()
      await page.waitForURL((u) => u.pathname === '/admin/login')
      await other.reload()
      await other.waitForURL((u) => u.pathname === '/admin/login')
      await page.goto('/account')
      await page.waitForURL((u) => u.pathname === '/admin/login')
    } finally {
      await context.close()
      await rm(profile, { recursive: true, force: true })
      await runSql(base, "UPDATE settings SET features = '{}'")
      await runSql(base, "DELETE FROM account WHERE user_id = 'owner'")
    }
  })

  test('no email: owner password first, links shown as unavailable', async ({
    newContext
  }) => {
    const page = await (await newContext()).newPage()
    await page.route('**/api/sign-in-methods', (route) =>
      route.fulfill({ json: { passwordSignIn: false, magicLink: false } })
    )
    await page.route('**/api/admin/settings', async (route) => {
      const response = await route.fetch()
      const settings = await response.json()

      for (const feature of settings.features) {
        if (feature.id === 'magicLink') {
          feature.unavailableReason = 'EMAIL_FROM_MISSING'
        }
      }

      await route.fulfill({ response, json: settings })
    })
    await page.goto('/admin/login')
    await expect(page.getByTestId('login-email')).toHaveCount(0)
    await submitOwnerPassword(page, 'not the password')
    await expect(page.getByTestId('login-error')).toBeVisible()
    await loginViaUi(page, ownerPassword())

    await page.goto('/admin/settings')
    const link = page.getByTestId('feature-magicLink')
    await expect(link).toContainText('Unavailable')
    await expect(link).toContainText('EMAIL_FROM')
    await expect(link.getByRole('checkbox')).toBeDisabled()
    await expect(link.getByRole('checkbox')).not.toBeChecked()
    await page.getByTestId('logout-button').click()
    await page.waitForURL((u) => u.pathname === '/admin/login')
  })
})
