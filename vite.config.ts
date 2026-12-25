import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// served at https://mehimanshupatil.github.io/mumbai-local-sim/
export default defineConfig({
  base: '/mumbai-local-sim/',
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      // The assets page (#79) is a page of its own, so the sim loads none of it.
      input: { main: 'index.html', assets: 'assets.html' },
    },
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'node',
  },
})
