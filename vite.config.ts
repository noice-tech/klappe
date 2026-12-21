import { cloudflare } from '@cloudflare/vite-plugin'
import preact from '@preact/preset-vite'
import tailwindcss from '@tailwindcss/vite'
import Icons from 'unplugin-icons/vite'
import { defineConfig } from 'vite'

const repoRoot = import.meta.dirname

/** unplugin-icons → Preact component (the built-in JSX compiler needs svgr/Babel). */
const preactIcon = (svg: string) => {
  const [, attrs = '', body = ''] =
    /^<svg([^>]*)>([\s\S]*)<\/svg>$/.exec(svg.trim()) ?? []

  const viewBox = /viewBox="([^"]+)"/.exec(attrs)?.[1]

  return `import { jsx } from 'preact/jsx-runtime'
export default (props) => jsx('svg', { viewBox: ${JSON.stringify(viewBox)}, ...props, dangerouslySetInnerHTML: { __html: ${JSON.stringify(body)} } })`
}

export default defineConfig({
  root: 'src/web',
  publicDir: `${repoRoot}/public`,
  plugins: [
    preact(),
    tailwindcss(),
    Icons({ compiler: { compiler: preactIcon, extension: 'js' } }),
    cloudflare({
      configPath: `${repoRoot}/wrangler.jsonc`,
      /** Builds into dist/klappe whatever the Worker is called; `pnpm run deploy` reads it there. */
      viteEnvironment: { name: 'klappe' },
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
