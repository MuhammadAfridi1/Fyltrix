import { cpSync } from 'node:fs'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/** Fonts and decoders that the PDF viewer loads when a file needs them (Android build only). */
const pdfAssets = (): Plugin => ({
  name: 'pdf-assets',
  closeBundle() {
    for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) cpSync(`node_modules/pdfjs-dist/${d}`, `../mobile/www/pdfjs/${d}`, { recursive: true })
  },
})

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), ...(mode === 'mobile' ? [pdfAssets()] : [])],
  build: { target: 'es2022' },
  // Only for working on the screens in a browser; the desktop app doesn't use this.
  server: { host: '127.0.0.1', port: 5173, proxy: { '/api': 'http://127.0.0.1:8765' } },
}))
