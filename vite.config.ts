import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    // Local dev hits the deployed function so we never need the key on this machine.
    proxy: {
      '/api': {
        target: 'https://asia-northeast3-woobin-1295.cloudfunctions.net',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api\/ai/, '/ai'),
      },
    },
  },
})
