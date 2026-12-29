import { readdir, readFile } from "node:fs/promises";
import { october6Database, october6Extras } from "./oct6-database";

/** These correct real map records of one campus and have nothing to work on here. */
const needsRecords = new Set(["20261007080000_uniben_bank_sports_ground_truth", "20261009001000_uniben_reference_pois", "20261013010000_uniben_map_reference_corrections", "20261013233000_uniben_field_records_correction"]);
const done = new Set([...october6Extras, "20261009100000_payment_idempotency_inbox"]);

/** The database as it is after every change in the folder, without a single record. */
export async function currentDatabase() {
  const db = await october6Database(), folder = new URL("../../../database/neon/migrations/", import.meta.url);
  const names = (await readdir(folder)).filter((name) => name.endsWith(".sql")).map((name) => name.slice(0, -4)).filter((name) => name > "20261006191000" && !done.has(name) && !needsRecords.has(name)).sort();
  for (const name of names) {
    try { await db.exec(await readFile(new URL(name + ".sql", folder), "utf8")); }
    catch (error) { await db.close(); throw new Error("Change " + name + " did not load: " + (error as Error).message); }
  }
  return db;
}
