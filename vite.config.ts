/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Zestawy testów: unit (domyślnie, dane testowe), live (prawdziwe API), audit (pełny audyt historyczny).
const suite = process.env.TEST_SUITE ?? 'unit'
const include = {
  unit: ['tests/*.test.{ts,tsx}'],
  live: ['tests/live/**/*.test.{ts,tsx}'],
  audit: ['tests/audit/**/*.test.{ts,tsx}'],
}[suite]

// base './' – aplikację można opublikować w dowolnym katalogu (np. GitHub Pages).
export default defineConfig({
  base: './',
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    include,
    testTimeout: suite === 'unit' ? 20000 : 120000,
  },
})
