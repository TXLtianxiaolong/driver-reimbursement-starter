import { embedded } from "./embedded.ts";
import { Pool, type PoolClient } from "@db/postgres";

type Row = Record<string, unknown>;

export interface Tx {
  query<T = Row>(sql: string, params?: readonly unknown[]): Promise<T[]>;
  queryOne<T = Row>(sql: string, params?: readonly unknown[]): Promise<T | null>;
}

export interface Db extends Tx {
  tx<T>(run: (connection: Tx) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

function queries(client: PoolClient): Tx {
  async function query<T>(sql: string, params?: readonly unknown[]): Promise<T[]> {
    const result = params?.length
      ? await client.queryObject(sql, [...params])
      : await client.queryObject(sql);
    return result.rows as T[];
  }

  return {
    query,
    async queryOne<T>(sql: string, params?: readonly unknown[]) {
      return (await query<T>(sql, params))[0] ?? null;
    },
  };
}

function connectionUrl(): string {
  let url: URL;
  try {
    url = new URL(Deno.env.get("DATABASE_URL") ?? "");
  } catch {
    throw new Error("请设置本地 PostgreSQL 的 DATABASE_URL。");
  }
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
    url.pathname.length < 2
  ) {
    throw new Error("DATABASE_URL 应指向回环地址上的专用 PostgreSQL 数据库。");
  }
  if (!url.searchParams.has("sslmode")) url.searchParams.set("sslmode", "disable");
  return url.href;
}

let database: Db | undefined;

export function db(): Db {
  if (database) return database;
  const path = Deno.env.get("EMBEDDED_DB");
  if (path) {
    const connection = embedded(path);
    database = {
      ...connection,
      async close() {
        await connection.close();
        database = undefined;
      },
    };
    return database;
  }
  const pool = new Pool(connectionUrl(), 8, true);

  async function withConnection<T>(run: (connection: Tx) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
      return await run(queries(client));
    } finally {
      client.release();
    }
  }

  database = {
    query: (sql, params) => withConnection((connection) => connection.query(sql, params)),
    queryOne: (sql, params) => withConnection((connection) => connection.queryOne(sql, params)),
    tx: (run) =>
      withConnection(async (connection) => {
        await connection.query("begin");
        try {
          const result = await run(connection);
          await connection.query("commit");
          return result;
        } catch (error) {
          await connection.query("rollback").catch(() => {});
          throw error;
        }
      }),
    close: () => {
      database = undefined;
      return pool.end();
    },
  };
  return database;
}
