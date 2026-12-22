// Drizzle Kit generates D1 SQLite migrations under worker/migrations.
// Always pass --name=<semantic_snake_case>, e.g. `pnpm db:generate -- --name=init_gaspacho`.
import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  dialect: 'sqlite',
  out: './migrations',
  schema: './src/db/schema.ts'
})
