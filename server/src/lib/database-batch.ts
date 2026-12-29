import { type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import type { Bindings } from "../types";
import { sqlClient } from "./database";

const dialect = new PgDialect();

/** Turns a compiled statement back into the tagged form the Neon client sends in a batch. */
function tagged(statement: SQL) {
  const { sql: text, params } = dialect.sqlToQuery(statement);
  const parts: string[] = [], values: unknown[] = [];
  let from = 0;
  for (const match of text.matchAll(/\$(\d+)/g)) {
    parts.push(text.slice(from, match.index));
    values.push(params[Number(match[1]) - 1]);
    from = match.index + match[0].length;
  }
  parts.push(text.slice(from));
  if (values.length !== params.length) throw new Error("Batch statement parameters do not match.");
  return { strings: Object.assign(parts, { raw: [...parts] }) as unknown as TemplateStringsArray, values };
}

/**
 * Sends several statements in one HTTP round trip and one transaction.
 * Use it for independent reads on one screen: a separate request for each
 * query is slower and spends the Worker's per-request allowance.
 */
export async function batch<T extends unknown[][]>(env: Bindings, statements: SQL[]): Promise<T> {
  const client = sqlClient(env);
  return (await client.transaction(statements.map((statement) => {
    const { strings, values } = tagged(statement);
    return client(strings, ...values);
  }))) as unknown as T;
}
