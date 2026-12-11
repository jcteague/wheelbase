import { defineConfig } from 'vitest/config'
import { resolve } from 'path'
import react from '@vitejs/plugin-react'
import { HOST_ZONES } from './src/shared/host-zones'

// `*.zones.test.*` files run once per host time zone (the zone projects below), not in the
// plain `main` / `renderer` projects.
const ZONES_TESTS = '**/*.zones.test.*'

const MAIN_TESTS = {
  environment: 'node' as const
}

// Shared by `renderer` and every `renderer-zones:*` project so the two cannot drift.
const RENDERER_PROJECT = {
  plugins: [react()],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src/renderer/src')
    }
  }
}

// jsdom + userEvent sheet tests can exceed the 5s default when all
// test files run in parallel under machine load
const RENDERER_TEST_TIMEOUT_MS = 15_000

const RENDERER_TESTS = {
  environment: 'jsdom' as const,
  globals: true,
  testTimeout: RENDERER_TEST_TIMEOUT_MS,
  setupFiles: ['src/renderer/src/test-setup.ts']
}

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src/renderer/src')
    }
  },
  test: {
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/**/*.test.{ts,tsx}',
        'src/**/*.d.ts',
        'src/preload/**',
        'src/main/index.ts',
        'src/renderer/src/main.tsx',
        'src/renderer/src/test-setup.ts',
        // Shared fixture builders. They import `vi`, so they are test infrastructure
        // rather than production code — measured only incidentally, by whichever
        // suites happen to use which builders. `test-setup.ts` above is the same
        // category; this generalises it to the `*test-utils.ts` modules.
        'src/**/*test-utils.ts'
      ]
    },
    projects: [
      {
        test: {
          ...MAIN_TESTS,
          name: 'main',
          include: ['src/main/**/*.test.ts', 'src/shared/**/*.test.ts'],
          exclude: [ZONES_TESTS, '**/node_modules/**']
        }
      },
      {
        ...RENDERER_PROJECT,
        test: {
          ...RENDERER_TESTS,
          name: 'renderer',
          include: [
            'src/renderer/**/*.test.tsx',
            'src/renderer/**/*.test.ts',
            'src/renderer/**/*.spec.tsx',
            'src/renderer/**/*.spec.ts'
          ],
          exclude: [ZONES_TESTS, '**/node_modules/**']
        }
      },
      // Node and Chromium read `TZ` when the worker process starts; the default `forks` pool gives
      // each project its own processes, so one zone cannot leak into another. The
      // host-zone.zones.test sentinels fail if a project's zone did not take effect.
      ...HOST_ZONES.map((zone) => ({
        test: {
          ...MAIN_TESTS,
          name: `main-zones:${zone}`,
          include: ['src/main/**/*.zones.test.ts', 'src/shared/**/*.zones.test.ts'],
          env: { TZ: zone }
        }
      })),
      ...HOST_ZONES.map((zone) => ({
        ...RENDERER_PROJECT,
        test: {
          ...RENDERER_TESTS,
          name: `renderer-zones:${zone}`,
          include: ['src/renderer/**/*.zones.test.{ts,tsx}'],
          env: { TZ: zone }
        }
      }))
    ]
  }
})
