import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    fs: { deny: ['**/data/**', '**/server/**', '**/.env*', '**/.git/**', '**/tests/**'] },
  },
  build: {
    // v0.17: split vendor code from app code so the first screen only
    // pays for react + icons + the explore view; deals/ai/weekly and
    // other heavy views load via dynamic import() in App.tsx.
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined
          if (id.includes('lucide-react')) return 'vendor-icons'
          if (id.includes('react')) return 'vendor-react'
          return 'vendor'
        },
      },
    },
  },
})
