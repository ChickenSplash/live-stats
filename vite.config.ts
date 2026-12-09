import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// /data/, /map/, /live/ and /api/ come from a running copy of the site: the homelab-style stack
// in dev/docker-compose.yml (:8097), or STACK_URL=http://localhost:8111 for the test server's mod.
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
