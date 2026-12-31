import { sql } from "drizzle-orm";
import type { Place } from "../noah/places";
import type { Bindings } from "../types";
import { database } from "./database";

let kept: { until: number; schools: Place[] } | null = null;
/** The names of all schools. They change a few times a year, so one copy serves an hour. Without them a paper only stays without the name of its school. */
export async function schoolList(env: Bindings): Promise<Place[]> {
  if (kept && kept.until > Date.now()) return kept.schools;
  const schools = await database(env).execute<Place>(sql`select id,name,slug from public.universities where deleted_at is null order by name`).then((found) => found.rows, () => []);
  if (schools?.length) kept = { until: Date.now() + 3_600_000, schools };
  return schools?.length ? schools : kept?.schools ?? [];
}
