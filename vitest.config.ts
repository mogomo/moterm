import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      // Main-process modules import 'electron'; under test they get a stub.
      electron: resolve(__dirname, 'tests/stubs/electron.ts'),
      // The same two the tsconfigs map and Vite resolves. Vitest does its own
      // resolution, so without these a test importing through an alias would
      // typecheck cleanly and then fail to run.
      '@shared': resolve(__dirname, 'src/shared'),
      '@renderer': resolve(__dirname, 'src/renderer/src')
    }
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts']
  }
})
