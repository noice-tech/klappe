# Klappe

**File transfer for video editors and teams, running on your own Cloudflare account.**
One private link per folder. Invite people by email or let anyone with the link in, and they upload and
download: camera cards, proxies, exports, whole project folders.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/noice-tech/klappe)

| Shared folder (what people with the link see)          | Your dashboard                               |
| ------------------------------------------------------ | -------------------------------------------- |
| ![Shared folder page](docs/screenshots/share-page.png) | ![Dashboard](docs/screenshots/dashboard.png) |

## Why Klappe

- **Pay only for what you use.** No subscription and no per-seat fees. You pay Cloudflare for
  storage and traffic, nothing else.
- **Often free.** Cloudflare's free tier is generous, so a solo editor or small team may never see a bill.
- **Made for video.** Huge files, whole folders, uploads that resume after a dropped connection,
  downloads that resume too. Built for editors and the people they work with.
- **Work as a team.** Team members manage every folder; only owners change the settings and the team.
- **You decide who gets in.** Invite guests to a folder to view or to upload, or open it for anyone with the link.
- **Feedback on the video itself.** Watch in the browser and comment at the exact moment.
- **You own it.** Clicking "Deploy" copies the code to your GitHub account. The app is yours: change
  it however you like.
- **Your domain, your brand.** Use `transfer.your-name.com` with your name, logo and colors.

## Get started

1. Create a Cloudflare account and turn on R2 (Storage & databases → R2).
2. Click **Deploy to Cloudflare** above. Choose an owner password (`OWNER_PASSWORD`), enter at least 32 random
   characters as `BETTER_AUTH_SECRET` and, if you like, your email address as `OWNER_EMAIL`.
3. Open `/admin` on your new app and sign in with the owner password.

Step-by-step guide: [docs/SETUP.md](docs/SETUP.md) (Deutsch: [docs/SETUP.de.md](docs/SETUP.de.md)).

Already running Klappe? [docs/UPDATE.md](docs/UPDATE.md) shows how to get the newest version
(Deutsch: [docs/UPDATE.de.md](docs/UPDATE.de.md)); [CHANGELOG.md](CHANGELOG.md) lists what changed.

## Optional features

Klappe runs on Cloudflare's free plan and without email. A few features need more; switch them on or off under
**Settings**. [How to set up email](docs/SETUP.md#sign-in-links-by-email).

<!-- features: checked against src/shared/features.ts by test/unit/docs.test.ts -->

| Feature                               | Needs                                   | At first |
| ------------------------------------- | --------------------------------------- | -------- |
| Open folders for anyone with the link |                                         | On       |
| Sign in with email and password       | Workers Paid plan                       | Off      |
| Sign in with an emailed link          | Email sending set up on your own domain | On       |
| Email people when new files arrive    | Email sending set up on your own domain | On       |

## License

[MIT](LICENSE).
