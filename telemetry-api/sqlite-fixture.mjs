import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const schema = readFileSync(new URL('./drizzle/0000_weekly_counters.sql', import.meta.url), 'utf8');

export function createTestDatabase() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(schema);
  const binding = {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async run() {
              return { meta: { changes: sqlite.prepare(sql).run(...values).changes } };
            },
            async all() {
              return { results: sqlite.prepare(sql).all(...values) };
            },
          };
        },
      };
    },
  };
  return { sqlite, binding };
}
