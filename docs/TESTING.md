# What was tested

Status as of 2026-12-13. Short version: uploads, resume and downloads were tested end to end in
Chromium, Firefox and WebKit, locally with a 60 GB file and live on Cloudflare with a 1 GiB file
under a 10 ms CPU cap. **Not tested:** a real Free-plan account, a real 50 GB transfer through
Cloudflare's network, real Safari/Edge, native folder drag and drop, and ZIP extraction in Windows
Explorer or macOS Archive Utility.

## Automated suites

| Suite                                            | Command                       | Result                                               |
| ------------------------------------------------ | ----------------------------- | ---------------------------------------------------- |
| Typecheck                                        | `pnpm typecheck`              | pass                                                 |
| Worker integration + unit tests (inside workerd) | `pnpm test`                   | 160 / 160                                            |
| End to end, Chromium                             | `pnpm e2e --project=chromium` | 39 / 39                                              |
| End to end, Firefox                              | `pnpm e2e --project=firefox`  | 36 passed, 3 skipped (Chromium-only folder download) |
| End to end, WebKit                               | `pnpm e2e --project=webkit`   | 36 passed, 3 skipped (Chromium-only folder download) |

Environment: Linux (WSL2), Node 24.22, pnpm 12.11, wrangler 4.172, @cloudflare/vite-plugin 1.72.1,
Vitest 5.1, Playwright 1.65 (its bundled Chromium, Firefox and WebKit engines, not branded Chrome,
Firefox or Safari).

The end-to-end suite runs the real app (`pnpm dev`, local R2 and D1) and covers:

- a guest uploads a nested camera folder (duplicate names in different folders, a 0-byte file, an
  NFD-encoded name, `.DS_Store` skipped), the studio adds an export, and the guest downloads single
  files and the ZIP; every file's SHA-256 is compared;
- an upload interrupted mid-file, resumed after a **browser restart**, and finished from a **different
  browser** with no local state; the server log shows no part was sent twice;
- single-file downloads resumed from an arbitrary byte offset (`Range` + `If-Range`);
- "Download all" into a folder (Chromium; the folder picker is mocked with the browser's private
  file system): finished files skipped, a half-finished one continued, a file Klappe did not write
  left untouched;
- duplicates (same file skipped, different file stored as `name (2).ext`), 48 files at once, two
  guests uploading the same file at once, expiry, the "didn't finish" banner, cleanup, and that
  folder A's link can never touch folder B.

## Large files

| Run                                    | Where                           | Result                                                                                                                                                                          |
| -------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 60 GiB (64,424,509,440 B, 3,840 parts) | local (`pnpm large-transfer`)   | upload killed at 50%, resumed: 0 parts re-sent; SHA-256 equal. Download cut at 23.8 GB and resumed at that exact byte; SHA-256 equal. 62 MiB/s up, 114 MiB/s down (local disk). |
| 1 GiB (64 parts)                       | live, Cloudflare, 10 ms CPU cap | same checks, all passed; 31 MiB/s up, 27 MiB/s down from Spain                                                                                                                  |

The 60 GiB run used the local emulator, so it shows that the protocol and the browser-independent
client hold up at that size, not how Cloudflare behaves over hours. Nothing was transferred at
50 GB through Cloudflare's network.

## Live checks on Cloudflare

A throwaway instance (Worker, R2 bucket, D1 database) on a Workers **Paid** account with
`limits.cpu_ms = 10` to imitate the Free plan's CPU limit; all deleted afterwards. A real Free
account was not available, so Free-plan enforcement itself was not observed.

| Check                               | Result                                                                                                                                                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Before `OWNER_PASSWORD` is set      | login answers 503 `LOGIN_DISABLED`, every admin route 401                                                                                                                                                           |
| CPU per upload part (16 MiB)        | median 4 ms, max 26 ms; 216 parts, none refused                                                                                                                                                                     |
| A corrupted part (one flipped byte) | refused with 422 by comparing R2's part ETag (the MD5 of what it stored) with the browser's MD5; nothing recorded; the upload then finished normally                                                                |
| Download through the edge           | strong ETag (the file's SHA-256) kept, not compressed; `Range` + `If-Range` resume from the exact byte                                                                                                              |
| ZIP, 23 files / 60 MB               | complete, extracts, all SHA-256 equal; 19 ms CPU                                                                                                                                                                    |
| ZIP, 300 and 900 small files        | complete, all SHA-256 equal; 176 ms and 640 ms CPU                                                                                                                                                                  |
| Deploy steps                        | D1 migrations, deploy and the R2 lifecycle rule (`[r2-lifecycle] done.`) ran                                                                                                                                        |
| Cleanup job                         | ran every minute on the test instance and reported its work; that it actually deletes expired and deleted folders' files after the 2-hour safety window is covered by the local end-to-end tests, not observed live |

**Known limit (ZIP on the Free plan):** building a ZIP costs about 0.6 ms of CPU per file. The
test instance tolerated 640 ms for 900 files, but an earlier run under sustained load cut such a ZIP
off. A cut-off ZIP resumes with the browser's Resume button (the archive supports `Range`), and
Chrome and Edge download files one by one instead, so they are not affected. Folders of hundreds of
small files on Safari or Firefox are where this can show up; Workers Paid removes the limit.

An earlier version hashed every part in the Worker. Measured live, that cost about 380 ms of CPU
per 16 MiB part and failed under the 10 ms cap, so it was replaced by the R2 ETag check above.

## Browser support

| Feature                                          | Chrome / Edge                                        | Safari                                      | Firefox                               |
| ------------------------------------------------ | ---------------------------------------------------- | ------------------------------------------- | ------------------------------------- |
| Upload files and folders, structure kept         | yes (tested: Chromium)                               | yes (tested: WebKit)                        | yes (tested: Firefox)                 |
| Upload resume after restart / in another browser | yes (tested)                                         | yes (tested: WebKit)                        | yes (tested)                          |
| Single-file download resume                      | browser download manager                             | download manager (not tested by hand)       | download manager (not tested by hand) |
| Download all                                     | straight into a folder, resumable (tested: Chromium) | ZIP, resumable via `Range` (tested: WebKit) | ZIP (tested: Firefox)                 |

Not covered by any automated test and not yet checked by hand: dragging a real folder from Finder or
Explorer (browsers cannot fake it; the folder walker is unit-tested), resuming in the browser's own
download list, ZIPs over 4 GiB in Windows Explorer, 7-Zip and macOS Archive Utility (the ZIP64
layout is unit-tested), and branded Edge and Safari.
