import { defineConfig, mergeConfig } from 'vitest/config'
import base from './vite.config'

// Testy na prawdziwym API Jolpica – wymagają internetu (uruchamiane w GitHub Actions).
export default mergeConfig(
  base,
  defineConfig({
    test: { include: ['tests/live/**/*.test.{ts,tsx}'], exclude: ['node_modules/**'], testTimeout: 90000 },
  }),
)
