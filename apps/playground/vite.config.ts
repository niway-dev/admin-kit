import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  // Fail instead of walking to the next free port: the auth base URL and the
  // cookies are tied to :3000, so a silent port change looks like an auth bug.
  server: { port: 3000, strictPort: true },
  // Order matters: tanstackStart generates the route tree and the entry,
  // react() compiles the JSX that comes out of it.
  plugins: [tanstackStart(), react()],
})
