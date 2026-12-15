# Klappe

**File transfer for video studios, running on your own Cloudflare account.**
One private link per folder. Your client and your studio both upload and download through it:
camera cards, proxies, exports, whole project folders.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/noice-tech/klappe)

| Shared folder (what your client sees)                  | Studio dashboard                                    |
| ------------------------------------------------------ | --------------------------------------------------- |
| ![Shared folder page](docs/screenshots/share-page.png) | ![Studio dashboard](docs/screenshots/dashboard.png) |

## Why Klappe

- **Pay only for what you use.** No subscription and no per-seat fees. You pay Cloudflare for
  storage and traffic, nothing else.
- **Often free.** Cloudflare's free tier is generous, so a small studio may never see a bill.
- **Made for video.** Huge files, whole folders, uploads that resume after a dropped connection,
  downloads that resume too. Built for studios, editors and their clients.
- **You own it.** Clicking "Deploy" copies the code to your GitHub account. The app is yours: change
  it however you like.
- **Your domain, your brand.** Use `transfer.your-studio.com` with your name, logo and colors.

## Get started

1. Create a Cloudflare account and turn on R2 (Storage & databases → R2).
2. Click **Deploy to Cloudflare** above and choose an owner password.
3. Open `/admin` on your new app and log in.

Step-by-step guide: [docs/SETUP.md](docs/SETUP.md) (Deutsch: [docs/SETUP.de.md](docs/SETUP.de.md)).

## License

[MIT](LICENSE).
