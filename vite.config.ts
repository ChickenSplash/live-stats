import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// /data/ is served by the nginx in dev/docker-compose.yml, as it is in production.
const data = process.env.DATA_URL ?? 'http://localhost:8097'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      '/data/': data,
    },
  },
})
