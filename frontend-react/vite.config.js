import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { configDefaults } from 'vitest/config'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    // Classic (?view=classic) is lazy-loaded and bundles Recharts (~500 kB);
    // avoiding a manual recharts chunk prevents Rolldown from hoisting React
    // into a charts chunk preloaded by Island and Next entry views.
    chunkSizeWarningLimit: 550,
  },
  test: {
    environment: 'jsdom',
    environmentOptions: {
      jsdom: {
        url: 'http://localhost:5173/',
      },
    },
    globals: true,
    setupFiles: './src/test/setup.js',
    // e2e/ holds the Playwright tests (npm run test:e2e).
    exclude: [...configDefaults.exclude, 'e2e/**'],
  },
  server: {
    allowedHosts: true,
    proxy: {
      '/ws': {
        target: 'ws://127.0.0.1:8002',
        ws: true,
      },
      '/health': {
        target: 'http://127.0.0.1:8002',
      },
    },
  },
})
