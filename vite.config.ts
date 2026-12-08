import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { handle } from './server/api.ts'

// The API runs inside the Vite dev server too, so `npm run dev` and `npm start`
// share one code path and one data directory.
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'nebulon-api',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          handle(req, res).then((done) => done || next(), next)
        })
      },
    },
  ],
  server: { port: 4317 },
})
