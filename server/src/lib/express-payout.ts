import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { database, firstRow } from "./database";
import { bachsAgentProvider, bachsPayoutMode } from "./bachs-connect";
import { sendBachsAgentPayout } from "./bachs-agent-payouts";

export function dailyPayoutLimit(env: Bindings): number {
  const setting = env.BACHS_AUTOMATIC_PAYOUT_DAILY_LIMIT_KOBO;
  if (
    !setting ||
    !/^[1-9][0-9]{0,9}$/.test(setting) ||
    Number(setting) > 1_000_000_000 ||
    !bachsAgentProvider(env) ||
    env.PAYMENTS_ENABLED !== "true" ||
    env.PAYOUTS_ENABLED !== "true" ||
    env.BACHS_AGENT_PAYOUTS_ENABLED !== "true"
  )
    return 0;
  return Number(setting);
}

/** A declined policy check leaves the existing manual review path intact.
 * A timeout after reservation is never grounds for a new withdrawal. */
export async function tryAutomaticPayout(
  env: Bindings,
  id: string,
  user: string,
  school: string,
  request: string,
) {
  const limit = dailyPayoutLimit(env);
  if (!limit) return;
  try {
    const result = firstRow(
      await database(env).execute<{ approved: boolean }>(sql`
      select app_private.approve_express_payout(${id}::uuid,${user}::uuid,${school}::uuid,${bachsPayoutMode(env)},${limit}::bigint,${request}) approved`),
    );
    if (result?.approved) await sendBachsAgentPayout(env, id);
  } catch {
    console.warn(
      JSON.stringify({ event: "payout.awaiting_reconciliation", request }),
    );
  }
}
