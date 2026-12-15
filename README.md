# Klappe

**Transfer folders for video editors that you host yourself.** Each folder gets one private link.
Your client and your studio both upload and download through that same link: camera cards, proxies,
exports, whole project folders. It runs on your own Cloudflare account (one Worker, one R2 bucket,
one D1 database) and works on the Workers **Free** plan.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/noice-tech/klappe)

> **Before you click:** turn on R2 in your Cloudflare dashboard (Storage & databases → R2). The
> step-by-step guide for non-developers is in **[docs/SETUP.md](docs/SETUP.md)**
> (German: **[docs/SETUP.de.md](docs/SETUP.de.md)**).

| Shared folder (what your client sees)                  | Studio dashboard                                    |
| ------------------------------------------------------ | --------------------------------------------------- |
| ![Shared folder page](docs/screenshots/share-page.png) | ![Studio dashboard](docs/screenshots/dashboard.png) |

## What it does

- **One folder = one link.** `https://<your-domain>/<name>-<code>`. The 12-character code is the only
  key, so nobody needs an account. The name part is decoration only.
- **Upload anything, any size.** Drag and drop files and whole folders, or use "Choose files" and
  "Choose folder". Folder structure is kept. Files up to about 879 GiB each.
- **Uploads survive interruptions.** Closed the laptop, lost Wi-Fi, restarted the browser? Select the
  same files again (in any browser) and only the missing pieces are sent. Every piece is checked:
  the browser computes its checksum, and R2 confirms it stored exactly those bytes.
- **Nothing is ever overwritten.** The same file again is skipped. A different file with the same
  name is stored as `name (2).ext` and marked as renamed.
- **Downloads that resume.** Single files resume in the browser's own download manager. "Download all"
  writes straight into a folder on Chrome and Edge (skipping what is already there), and becomes a
  resumable ZIP on Safari and Firefox (no compression, so it starts immediately).
- **Links expire.** 7, 30 or 90 days, a custom date, or never. Expired folders are deleted
  automatically. You can extend a folder, make a new link (the old one stops working), or delete it.
- **Your studio's look.** Studio name, logo and accent color. English and German interface.
- **Quotas.** 500 GB per folder and 2 TB for the whole instance by default, both adjustable.

Not in v1, on purpose: email notifications, folder passwords, previews or thumbnails, comments,
several studio accounts, client accounts, end-to-end encryption.

## Deploy

1. Create a Cloudflare account and enable R2 (see [docs/SETUP.md](docs/SETUP.md), step 1).
2. Click **Deploy to Cloudflare** above. Cloudflare copies this repository to your GitHub account,
   creates the R2 bucket and the D1 database, asks for your **owner password**, then builds and deploys.
3. Open `https://klappe.<your-subdomain>.workers.dev/admin` and log in.

A custom domain (for example `transfer.your-studio.com`) can be added later in the Cloudflare
dashboard. Costs and the Free plan's daily limits are explained in plain words in the setup guide.
What was tested, in which browsers: [docs/TESTING.md](docs/TESTING.md).

### Deploy from the command line instead

```sh
pnpm install
npx wrangler login
npx wrangler d1 create klappe-db          # copy the printed database_id into wrangler.jsonc
npx wrangler r2 bucket create klappe-files
npx wrangler secret put OWNER_PASSWORD    # asks for the value
pnpm build && pnpm run deploy             # applies D1 migrations, deploys, sets the R2 lifecycle rule
```

`pnpm run deploy` runs `scripts/r2-lifecycle.mjs` at the end. It replaces the bucket's default rule
("abort unfinished multipart uploads 7 days after they started") with a single 30-day rule, so long
uploads can be resumed after a week; Klappe's own hourly cleanup removes uploads that have been idle
for 7 days. The step is best effort and never fails a deploy. Preview it with
`node scripts/r2-lifecycle.mjs --dry-run`.

Optional secret: `SESSION_SECRET` (a long random string) adds extra entropy to the login cookie
signature when the owner password is short. Changing `OWNER_PASSWORD` always logs out every session.

## Local development

Requirements: Node 24 (see `.node-version`) and pnpm (the version is pinned in `package.json`,
`corepack enable` picks it up).

```sh
pnpm install
cp .dev.vars.example .dev.vars   # then set OWNER_PASSWORD=... in .dev.vars
pnpm db:migrate:local            # creates the local D1 schema in .wrangler/state
pnpm dev                         # http://localhost:5199  (studio login at /admin)
```

The dev server runs the real Worker inside workerd through `@cloudflare/vite-plugin`, with local R2
and D1. To trigger the hourly cleanup by hand while `pnpm dev` runs:
`curl "http://localhost:5199/cdn-cgi/handler/scheduled?cron=17+*+*+*+*"`.

## Tests

```sh
pnpm typecheck         # web, worker, tests and node configs
pnpm test              # Vitest: Worker integration + unit tests, run inside workerd
pnpm e2e:install       # once: Playwright browsers (Chromium, Firefox, WebKit)
pnpm e2e               # Playwright end-to-end against pnpm dev on port 5199
pnpm check             # typecheck + test + build
pnpm fixtures          # deterministic test files in test/fixtures/generated/
pnpm large-transfer --size 4G --dir /path/with/space    # upload/kill/resume/download run (needs 1× size on disk)
```

WebKit on Linux needs system libraries: `sudo pnpm exec playwright install-deps webkit`.
What was tested and what was not: [docs/TESTING.md](docs/TESTING.md).

## Architecture

One Cloudflare Worker (TypeScript, [Hono](https://hono.dev)) serves the API and the
[Preact](https://preactjs.com) single-page app (Vite, Tailwind CSS v4) through Workers Static
Assets. Files live in a private R2 bucket; folders, upload sessions and settings live in D1.

- Upload pieces (16–90 MiB) are streamed through the Worker into R2 multipart uploads, so no R2 API
  token is needed and the 100 MB request limit of the Free plan is respected.
- The browser hashes in a Web Worker ([hash-wasm](https://github.com/Daninet/hash-wasm): SHA-256 and
  CRC32 of the file, SHA-256 and MD5 of each piece). The Worker streams each piece straight into R2
  without touching the bytes (the Free plan allows 10 ms CPU per request) and records it in D1 only
  when R2's ETag for the piece, which is the MD5 of what R2 stored, equals the browser's MD5. D1 is
  the single source of truth for resume.
- "Download all" on Safari and Firefox is a deterministic, store-only ZIP64 stream built by the
  Worker from precomputed CRC32s. Its size is known up front, so ranges and resume work.
- An hourly cron deletes expired folders and aborts abandoned uploads, in small bounded batches.

Code map: `src/worker` (API, ZIP streaming, cleanup), `src/web` (app, upload engine, downloads),
`src/shared` (protocol types and constants used by both), `migrations` (D1 schema), `test` (Vitest
and Playwright).

## Licenses

Klappe is released under the [MIT License](LICENSE).

The production build bundles a few npm packages (Preact, @preact/signals, Hono, hash-wasm). Their
license texts are collected in [`THIRD-PARTY-LICENSES.txt`](THIRD-PARTY-LICENSES.txt). The file is
generated, not written by hand. After adding, removing or upgrading a production dependency,
regenerate and commit it:

```sh
pnpm licenses:generate   # generate-license-file over package.json "dependencies" (production only)
```

The test suite checks that the committed file matches the current dependencies. The
[Inter](https://rsms.me/inter/) font is served from `public/fonts` under the SIL Open Font License
([`public/fonts/Inter-OFL.txt`](public/fonts/Inter-OFL.txt)); the icons are
[Heroicons](https://heroicons.com) (MIT).
