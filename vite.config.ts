import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { cloudflare } from '@cloudflare/vite-plugin'

export default defineConfig({
  plugins: [react(), tailwindcss(), cloudflare()],
  optimizeDeps: {
    exclude: ['@jsquash/webp'],
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const norm = id.replaceAll('\\', '/')
          if (norm.includes('/node_modules/three/')) {
            return 'three-engine'
          }
          if (norm.includes('/node_modules/react/') || norm.includes('/node_modules/react-dom/')) {
            return 'react-vendor'
          }
        },
      },
    },
    chunkSizeWarningLimit: 800,
  },
})
