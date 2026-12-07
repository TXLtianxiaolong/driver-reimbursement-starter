import { db } from "./db.ts";

export async function migrate(): Promise<void> {
  const directory = new URL("./migrations/", import.meta.url);
  const names: string[] = [];
  for await (const entry of Deno.readDir(directory)) {
    if (entry.isFile && /^\d{4}_[a-z0-9_]+\.sql$/.test(entry.name)) names.push(entry.name);
  }
  await db().tx(async (tx) => {
    await tx.query("select pg_advisory_xact_lock(1279417681, 1)");
    await tx.query(`
      create table if not exists classroom_migrations (
        name text primary key,
        applied_at timestamptz not null default now()
      )
    `);
    for (const name of names.sort()) {
      if (await tx.queryOne("select name from classroom_migrations where name = $1", [name])) {
        continue;
      }
      await tx.query(await Deno.readTextFile(new URL(name, directory)));
      await tx.query("insert into classroom_migrations(name) values ($1)", [name]);
    }
  });
}
