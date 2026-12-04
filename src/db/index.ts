import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool, type PoolConfig } from "pg";
import * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema>;

type DbGlobal = {
  pool?: Pool;
  db?: Database;
};

const globalForDb = globalThis as unknown as { __pulsewatchDb?: DbGlobal };

function poolConfig(): PoolConfig {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not configured");
  const ssl =
    /sslmode=(require|verify-ca|verify-full)/.test(url) || process.env.DATABASE_SSL === "true"
      ? { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== "false" }
      : undefined;

  return {
    connectionString: url,
    max: Number(process.env.DATABASE_POOL_MAX ?? 5),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
    ssl,
    application_name: process.env.PULSEWATCH_SERVICE ?? "pulsewatch-web",
  };
}

export function getPool(): Pool {
  if (!globalForDb.__pulsewatchDb) globalForDb.__pulsewatchDb = {};
  const store = globalForDb.__pulsewatchDb;
  if (!store.pool) {
    store.pool = new Pool(poolConfig());
    store.pool.on("error", (err) => {
      console.error("[db] idle client error", err.message);
    });
  }
  return store.pool;
}

export function getDb(): Database {
  if (!globalForDb.__pulsewatchDb) globalForDb.__pulsewatchDb = {};
  const store = globalForDb.__pulsewatchDb;
  if (!store.db) {
    store.db = drizzle(getPool(), { schema });
  }
  return store.db;
}

export async function closeDb(): Promise<void> {
  const store = globalForDb.__pulsewatchDb;
  if (store?.pool) {
    await store.pool.end();
    store.pool = undefined;
    store.db = undefined;
  }
}

export { schema };
