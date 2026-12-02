import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// /data/, /map/ and /live/ are served by the stack in dev/docker-compose.yml, as in production.
const stack = process.env.STACK_URL ?? 'http://localhost:8097'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      '/data/': stack,
      '/map/': stack,
      '/live/': stack,
      '/api/': stack,
    },
  },
})
