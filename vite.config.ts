import { cloudflare } from '@cloudflare/vite-plugin'
import preact from '@preact/preset-vite'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

const repoRoot = import.meta.dirname

export default defineConfig({
  root: 'src/web',
  publicDir: `${repoRoot}/public`,
  plugins: [
    preact(),
    tailwindcss(),
    cloudflare({
      configPath: `${repoRoot}/wrangler.jsonc`,
      persistState: { path: `${repoRoot}/.wrangler/state` }
    })
  ],
  server: {
    allowedHosts: ['.ts.net']
  },
  build: {
    outDir: `${repoRoot}/dist`,
    emptyOutDir: true,
    assetsDir: 'assets',
    sourcemap: true
  },
  optimizeDeps: {
    // EXTERNAL: without pre-bundling, Vite discovers hash-wasm on the first upload, re-optimizes and
    // reloads the page, which drops the user's file selection.
    include: ['hash-wasm']
  },
  worker: {
    format: 'es'
  }
})
