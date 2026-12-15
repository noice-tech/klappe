import { cloudflare } from "@cloudflare/vite-plugin";
import preact from "@preact/preset-vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [preact(), tailwindcss(), cloudflare()],
  server: {
    // `pnpm dev:tailscale` shares the dev server at https://<machine>.<tailnet>.ts.net:<port>.
    allowedHosts: [".ts.net"],
  },
  build: {
    // Hashed client assets live under /assets/ (served without invoking the Worker, see wrangler.jsonc).
    assetsDir: "assets",
    sourcemap: true,
  },
  optimizeDeps: {
    // Pre-bundle the hash worker's dependency up front; otherwise Vite discovers it on the first upload,
    // re-optimizes and reloads the page, which drops the user's file selection.
    include: ["hash-wasm"],
  },
  worker: {
    // The hashing Web Worker is an ES module worker.
    format: "es",
  },
});
