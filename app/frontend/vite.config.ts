import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import viteReact from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

import routes from './routes.config'

export default defineConfig({
  resolve: { tsconfigPaths: true, dedupe: ['react', 'react-dom'] },
  build: { outDir: '../dist/pages', emptyOutDir: true, chunkSizeWarningLimit: 2000 },
  plugins: [tanstackRouter(routes), tailwindcss(), viteReact()],
})
