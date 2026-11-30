import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  devtools: {
    // Remove this `apply` property to enable devtools for build as well
    apply: 'serve',
  },
  plugins: [react()],
  resolve: {
    // The website uses the app's text, colours and pop-ups. Only import files from here that don't use React Native.
    alias: { '@app': fileURLToPath(new URL('../mobile/src', import.meta.url)) },
  },
  server: {
    // The sign-in cookies need the website, admin panel and API on the same address, in production too.
    proxy: { '/api': 'http://localhost:4000' },
    // Lets the development server read the shared files from the app.
    fs: { allow: ['.', '../mobile/src'] },
  },
})
