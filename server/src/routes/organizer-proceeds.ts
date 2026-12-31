import { Hono } from "hono";
import { sql } from "drizzle-orm";
import { database, firstRow } from "../lib/database";
import { currentUser } from "../middleware/auth";
import { id, input } from "../lib/input";
import { AppError } from "../lib/errors";
import { quotePayout, payoutQuoteSchema } from "../lib/payouts";
import { bachsAgentProvider } from "../lib/bachs-connect";
import type { Bindings, Variables } from "../types";
export const proceedsRoutes = new Hono<{
  Bindings: Bindings;
  Variables: Variables;
}>();
proceedsRoutes.get("/:id/withdrawals", async (c) => {
  const u = currentUser(c),
    collection = id(c.req.param("id")),
    mode = c.env.ENVIRONMENT === "production" ? "live" : "test";
  c.header("Cache-Control", "private, no-store");
  const result = firstRow(
    await database(c.env).execute<{
      available: string | null;
      history: unknown;
    }>(sql`
    select app_private.collection_available(f.id,f.owner,f.institution_id,${mode}) available,
      coalesce((select json_agg(recent) from (
        select p.id,p.status,p.amount_kobo,s.bank_net_kobo,p.requested_at,s.failure_release_journal_id is not null or p.status in ('REJECTED','REVERSED') as returned
        from app_private.collection_releases w join app_private.agent_payout_settlements s on s.quote_id=w.quote_id
        join public.payout_requests p on p.id=s.payout_id and p.requested_by_user_id=s.user_id and p.university_id=s.university_id
        where w.collection_id=f.id and w.user_id=f.owner and w.university_id=f.institution_id and w.provider_mode=${mode}
        order by p.requested_at desc limit 10
      ) recent),'[]'::json) history
    from app_private.collections f where f.id=${collection}::uuid and f.owner=${u.id}::uuid and f.institution_id=${u.universityId}::uuid`),
  );
  if (!result)
    throw new AppError(
      404,
      "NOT_FOUND",
      "No organizer balance is available for this account.",
    );
  return c.json({
    availableKobo: Number(result.available),
    history: result.history,
  });
});
proceedsRoutes.post("/:id/withdrawal-quote", async (c) => {
  const u = currentUser(c),
    collection = id(c.req.param("id")),
    data = await input(c, payoutQuoteSchema);
  if (!bachsAgentProvider(c.env))
    throw new AppError(
      503,
      "FEATURE_DISABLED",
      "Organizer withdrawals need an active Bachs account.",
    );
  const mode = c.env.ENVIRONMENT === "production" ? "live" : "test";
  const eligible = firstRow(
    await database(c.env).execute<{ allowed: boolean }>(sql`
    select app_private.collection_available(${collection}::uuid,${u.id}::uuid,${u.universityId}::uuid,${mode}) >= ${data.amountKobo}::bigint allowed`),
  );
  if (!eligible?.allowed)
    throw new AppError(
      409,
      "CONFLICT",
      "Enter an amount within your available proceeds.",
    );
  return c.json({ quote: await quotePayout(c.env, u, data, collection) });
});
