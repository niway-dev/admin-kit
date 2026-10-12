import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  // Vite does not put .env values on process.env, which is where the server
  // modules read them. Existing environment variables win over the file.
  for (const [key, value] of Object.entries(loadEnv(mode, process.cwd(), ''))) {
    process.env[key] ??= value
  }

  return {
    // Port 3100, and fail instead of walking to the next free port. The
    // playground in this repository owns 3000, and the auth base URL and the
    // cookies are tied to this origin, so a silent port hop would look like an
    // auth or cookie bug.
    server: { port: 3100, strictPort: true },
    // Order matters: tanstackStart generates the route tree and the entry,
    // react() compiles the JSX that comes out of it.
    plugins: [tanstackStart(), react()],
  }
})
