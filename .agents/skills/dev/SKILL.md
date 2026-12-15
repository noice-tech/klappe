---
name: dev
description: Start this tree's dev server on a free port in a persistent Treeport terminal and share it on the tailnet with Tailscale Serve. Use when asked to start, run or share the dev server.
---

# Dev server

1. Run `treeport context` and `treeport terminal list --worktree .`. If a "Dev server" terminal is already running in this tree, don't start another: capture it and report its URLs.
2. Otherwise run `treeport terminal create --worktree . --name "Dev server" -- pnpm dev:tailscale`.
   The script (`scripts/dev-tailscale.mjs`) picks a free port from 5200 up that Tailscale Serve isn't
   already using, runs `vite dev` on it and a foreground `tailscale serve --https=<port>` for it.
   Closing the terminal (or Ctrl+C) stops both and removes the Serve mapping.
3. `treeport terminal wait <id> --until idle --timeout 60s`, then `treeport terminal capture <id> --lines 80`.
   Find the `Local:` and `Tailscale:` lines and Vite's ready message. If the process exited or shows an
   error, report the output; don't retry blindly.
4. Reply with both URLs and the terminal ID.

`pnpm dev` (fixed port 5199) stays for the Playwright suite; don't use it here.
