import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/** Writes sw.js with the list of built files, so the app opens without a connection. */
const serviceWorker = (): Plugin => ({
  name: 'service-worker',
  apply: 'build',
  generateBundle(_, bundle) {
    const files = ['./', ...Object.keys(bundle).filter(f => f !== 'index.html'), ...readdirSync('public')].map(f => f === './' ? f : `./${f}`)
    const hash = createHash('sha256').update(JSON.stringify(files)).update(readFileSync('index.html')).update(readFileSync('src/sw.js'))
    for (const f of readdirSync('public')) hash.update(readFileSync(`public/${f}`))
    this.emitFile({
      type: 'asset', fileName: 'sw.js',
      source: readFileSync('src/sw.js', 'utf8').replace('__FILES__', JSON.stringify(files)).replace('__VERSION__', hash.digest('hex').slice(0, 10)),
    })
  },
})

// Relative base: works at username.github.io/any-repo-name without changes.
export default defineConfig({ base: './', plugins: [react(), serviceWorker()], server: { port: 5173, strictPort: true }, build: { chunkSizeWarningLimit: 700 } })
