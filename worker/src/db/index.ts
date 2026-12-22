// Drizzle D1 client factory and schema exports.
import { drizzle } from 'drizzle-orm/d1'

import * as schema from './schema.ts'

export function createDb(database: D1Database) {
  return drizzle(database, { schema })
}

export type AppDb = ReturnType<typeof createDb>
export * from './schema.ts'
