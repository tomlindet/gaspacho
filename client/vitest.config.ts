// Separate Vitest config so pure client unit tests run without launching the Workers runtime.
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts']
  }
})
