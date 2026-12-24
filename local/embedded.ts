import { PGlite, type Transaction } from "pglite";
import type { Db, Tx } from "./db.ts";
function adapt(c: PGlite | Transaction): Tx {
  async function query<T>(sql: string, params?: readonly unknown[]): Promise<T[]> {
    if (!params?.length) return (await c.exec(sql)).at(-1)?.rows as T[] ?? [];
    return (await c.query<T>(sql, [...params])).rows;
  }
  return {
    query,
    async queryOne<T>(sql: string, params?: readonly unknown[]) {
      return (await query<T>(sql, params))[0] ?? null;
    },
  };
}
export function embedded(path: string): Db {
  const pg = new PGlite(path);
  return {
    ...adapt(pg),
    tx: (run) => pg.transaction((t) => run(adapt(t))),
    close: () => pg.close(),
  };
}
