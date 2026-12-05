import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// base './' – aplikację można opublikować w dowolnym katalogu (np. GitHub Pages).
export default defineConfig({
  base: './',
  plugins: [react()],
})
