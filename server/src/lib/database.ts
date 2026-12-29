import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import { drizzle, type NeonHttpDatabase } from "drizzle-orm/neon-http";

import type { Bindings } from "../types";
import { AppError } from "./errors";
import { measureDatabase, readMetrics } from "./read-cache-metrics";
import { settledQuestions } from "./settled-schema";

type DatabaseClient = NeonHttpDatabase<Record<string, never>> & {
  $client: NeonQueryFunction<false, false>;
};
const clients = new WeakMap<Bindings, NeonQueryFunction<false, false>>();
const databases = new WeakMap<Bindings, DatabaseClient>();

// Neon query promises are lazy and are also passed into transaction(). Keep
// their parameterizedQuery/options intact; measure at execution, not creation.
function instrumentQuery<T extends object>(env: Bindings, query: T): T {
  return new Proxy(query, {
    get(target, property, receiver) {
      if (property === "then") return (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) =>
        measureDatabase(env, 1, () => (target as unknown as PromiseLike<unknown>).then(value => value)).then(resolve, reject);
      if (property === "catch") return (reject: (error: unknown) => unknown) =>
        measureDatabase(env, 1, () => (target as unknown as PromiseLike<unknown>).then(value => value)).catch(reject);
      if (property === "finally") return (finish: () => void) =>
        measureDatabase(env, 1, () => (target as unknown as PromiseLike<unknown>).then(value => value)).finally(finish);
      return Reflect.get(target, property, receiver);
    },
  });
}

export function sqlClient(env: Bindings): NeonQueryFunction<false, false> {
  if (!env.DATABASE_URL) {
    throw new AppError(503, "PROVIDER_UNAVAILABLE", "The database connection is not configured.");
  }

  const existing = clients.get(env);
  if (existing) return existing;
  const client = neon(env.DATABASE_URL, {
    fetchOptions: { cache: "no-store" },
    fullResults: false,
  });
  if (!readMetrics(env)) return client;
  const measured = new Proxy(client, {
    apply(target, thisArg, args) { return instrumentQuery(env, Reflect.apply(target, thisArg, args)); },
    get(target, property, receiver) {
      if (property === "query") return (...args: Parameters<typeof client.query>) => instrumentQuery(env, target.query(...args));
      if (property === "transaction") return (queries: Parameters<typeof client.transaction>[0], options: Parameters<typeof client.transaction>[1]) => {
        if (typeof queries === "function") {
          const callback = (sql: Parameters<typeof queries>[0]) => {
            const batch = queries(sql);
            const metrics = readMetrics(env);
            if (metrics) metrics.dbQueries += batch.length;
            return batch;
          };
          return measureDatabase(env, 0, () => Reflect.apply(target.transaction, target, [callback, options]) as Promise<unknown>);
        }
        return measureDatabase(env, queries.length, () => target.transaction(queries, options));
      };
      return Reflect.get(target, property, receiver);
    },
  });
  clients.set(env, measured);
  return measured;
}

/** The names in the answer when a statement only asks whether tables exist and production has already said yes. */
export function settledNames(query: unknown): string[] | undefined {
  const chunks = (query as { queryChunks?: { value?: unknown }[] } | null)?.queryChunks, words = chunks?.length === 1 ? chunks[0]?.value : undefined;
  if (!Array.isArray(words) || !words.every((word) => typeof word === "string")) return undefined;
  const text = words.join("").replace(/\s+/g, " ").trim();
  return Object.hasOwn(settledQuestions, text) ? settledQuestions[text] : undefined;
}
/**
 * "Is this table here?" was asked again on every request, because each request has bindings of its own and the answers
 * were remembered for the bindings. Every such question is a trip across the Atlantic, so production does not ask.
 */
function answerSettled(db: DatabaseClient) {
  const ask = db.execute.bind(db);
  db.execute = ((query: Parameters<typeof ask>[0]) => {
    const names = settledNames(query);
    return names ? Promise.resolve({ rows: [Object.fromEntries(names.map((name) => [name, true]))], rowCount: 1, fields: [], command: "SELECT", rowAsArray: false }) : ask(query);
  }) as typeof db.execute;
}

export function database(env: Bindings): DatabaseClient {
  const existing = databases.get(env);
  if (existing) return existing;
  const db = drizzle(sqlClient(env)) as DatabaseClient;
  if (env.SCHEMA_SETTLED === "true") answerSettled(db);
  if (readMetrics(env)) databases.set(env, db);
  return db;
}

export function firstRow<T>(result: { rows: T[] }): T | undefined {
  return result.rows[0];
}
