import { proceedsRoutes } from "./organizer-proceeds";
import { bachsPaymentMethodMatches } from "../lib/bachs-pricing";
import { Hono } from "hono";
import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import { database, firstRow, sqlClient } from "../lib/database";
import { id, input } from "../lib/input";
import { AppError } from "../lib/errors";
import { currentUser } from "../middleware/auth";
import {
  createBachsCheckout,
  getBachsCheckout,
  getBachsCheckoutSettings,
  getBachsPayment,
  bachsNgnToKobo,
} from "../lib/bachs";
import { bachsCollectionsEnabled, collectionConfigured } from "../lib/collection-provider";
import type { Bindings, Variables } from "../types";

export const contributionRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
contributionRoutes.route("/",proceedsRoutes);
const field = z
  .object({
    label: z.string().trim().min(1).max(70),
    type: z.enum(["text", "choice", "date"]),
    options: z.array(z.string().trim().min(1).max(60)).max(30),
  })
  .strict()
  .refine((f) =>
    f.type === "choice"
      ? f.options.length >= 2 && new Set(f.options).size === f.options.length
      : !f.options.length,
  );
export const schema = z
  .object({
    title: z.string().trim().min(3).max(100),
    price: z.number().int().min(100).max(500000),
    fields: z
      .array(field)
      .min(1)
      .max(20)
      .refine((f) => new Set(f.map((x) => x.label.toLowerCase())).size === f.length),
    requestId: z.string().uuid(),
  })
  .strict();
type Form = z.infer<typeof schema>;
const missing = () => new AppError(404, "NOT_FOUND", "This collection is unavailable.");
const mode = (env: Bindings) => (env.ENVIRONMENT === "production" ? "live" : "test");
const enabled = (env: Bindings) =>
  env.PAYMENTS_ENABLED === "true" &&
  env.CONTRIBUTE_CHECKOUT_ENABLED === "true" &&
  bachsCollectionsEnabled(env) &&
  collectionConfigured(env) &&
  env.BACHS_API_KEY?.startsWith(mode(env) === "live" ? "sk_live_" : "sk_sandbox_") === true;
export function validResponses(fields: Form["fields"], answers: string[]) {
  return (
    fields.length === answers.length &&
    fields.every((f, i) => {
      const a = answers[i]!;
      if (!a.trim() || a.length > 220) return false;
      if (f.type === "choice") return f.options.includes(a);
      if (f.type === "date")
        return (
          /^\d{4}-\d\d-\d\d$/.test(a) &&
          Number.isFinite(Date.parse(a)) &&
          new Date(a).toISOString().slice(0, 10) === a
        );
      return true;
    })
  );
}
contributionRoutes.get("/", async (c) => {
  const u = currentUser(c);
  const offset = Math.max(0, Math.min(100000, parseInt(c.req.query("offset") || "0", 10) || 0));
  const history = c.req.query("view") === "payments";
  const forms = await database(c.env).execute(
    history
      ? sql`select f.id, f.title, f.price, f.closed, e.id event_id, r.receipt_no,
        r.provider_paid_at paid_at, o.created_at, p.display_name organizer, o.amount total_kobo, o.service_fee_kobo
      from app_private.contribution_orders o
      join app_private.collections f on f.id=o.collection_id
      left join app_private.campus_events e on e.collection_id=f.id
      left join app_private.contribution_receipts r on r.reference=o.reference and r.collection_id=f.id and r.beneficiary=f.owner
      left join public.profiles p on p.user_id=f.owner and p.university_id=f.institution_id and p.deleted_at is null
      where f.institution_id=${u.universityId}::uuid and o.payer=${u.id}::uuid and o.provider_mode=${mode(c.env)}
      order by o.created_at desc,f.id limit 101 offset ${offset}`
      : sql`select f.id,f.title,f.price,(f.closed or coalesce(e.starts_at<=now(),false)) closed,e.id event_id,
          (select count(*)::int from app_private.contribution_receipts r join app_private.contribution_orders o
              on o.reference=r.reference and o.collection_id=f.id and o.provider_mode=${mode(c.env)}
              where f.id=r.collection_id and r.beneficiary=f.owner) paid
        from app_private.collections f left join app_private.campus_events e on e.collection_id=f.id
        where f.owner=${u.id}::uuid and f.institution_id=${u.universityId}::uuid order by f.created_at desc,f.id limit 101 offset ${offset}`,
  );
  return c.json({ forms: forms.rows.slice(0, 100), more: forms.rows.length > 100 });
});
contributionRoutes.post("/", async (c) => {
  const u = currentUser(c),
    v = await input(c, schema);
  const saved = firstRow(
    await database(c.env)
      .execute(sql`insert into app_private.collections(institution_id,owner,title,price,fields,request_id) values(${u.universityId}::uuid,${u.id}::uuid,${v.title},${v.price},${JSON.stringify(v.fields)}::jsonb,${v.requestId}::uuid)
 on conflict(owner,request_id) do update set title=collections.title where collections.institution_id=excluded.institution_id and collections.price=excluded.price and collections.title=excluded.title and collections.fields=excluded.fields returning id`),
  );
  if (!saved)
    throw new AppError(409, "CONFLICT", "This request was already used. Refresh the collections list.");
  return c.json(saved, 201);
});
contributionRoutes.get("/:id", async (c) => {
  const u = currentUser(c),
    db = database(c.env),
    key = id(c.req.param("id"));
  const form = firstRow(
    await db.execute<{
      owner: string;
    }>(sql`select f.id,f.title,f.price,f.fields,f.owner,(f.closed or coalesce(e.starts_at<=now(),false)) closed,
 e.id event_id,p.display_name organizer,o.reference,
 coalesce(o.service_fee_kobo,f.price * 5) service_fee_kobo,
 coalesce(o.amount,f.price*100 + f.price * 5) total_kobo,
 null::text checkout_url,o.checkout_id is not null has_checkout,
 r.receipt_no,r.provider_paid_at paid_at,o.answers from app_private.collections f join public.profiles p on p.user_id=f.owner and p.university_id=f.institution_id and p.deleted_at is null
 left join app_private.campus_events e on e.collection_id=f.id
 left join app_private.contribution_orders o on o.collection_id=f.id and o.payer=${u.id}::uuid and o.provider_mode=${mode(c.env)}
 left join app_private.contribution_receipts r on r.reference=o.reference and r.collection_id=f.id and r.beneficiary=f.owner
 where f.id=${key}::uuid and f.institution_id=${u.universityId}::uuid`),
  );
  if (!form) throw missing();
  return c.json({ form, enabled: enabled(c.env) });
});
contributionRoutes.get("/:id/receipts", async (c) => {
  c.header("Cache-Control", "private, no-store");
  const u = currentUser(c),
    start = Math.max(0, Number.parseInt(c.req.query("after") || "0", 10) || 0);
  const rows = await database(c.env)
    .execute(sql`select r.receipt_no,r.provider_paid_at paid_at,o.answers,f.price,r.debit_clearing_kobo total_kobo,r.credit_service_fee_kobo service_fee_kobo,p.display_name payer from app_private.collections f
 join app_private.contribution_receipts r on r.collection_id=f.id and r.beneficiary=f.owner join app_private.contribution_orders o on o.reference=r.reference and o.collection_id=f.id and o.provider_mode=${mode(c.env)}
 left join public.profiles p on p.user_id=o.payer and p.university_id=f.institution_id and p.deleted_at is null where f.id=${id(c.req.param("id"))}::uuid and f.owner=${u.id}::uuid and f.institution_id=${u.universityId}::uuid and r.receipt_no>${start} order by r.receipt_no limit 150`);
  return c.json({ rows: rows.rows });
});
contributionRoutes.post("/:id/close", async (c) => {
  const u = currentUser(c);
  const result = firstRow(
    await database(c.env).execute(
      sql`update app_private.collections set closed=true where id=${id(c.req.param("id"))}::uuid and owner=${u.id}::uuid and institution_id=${u.universityId}::uuid returning id`,
    ),
  );
  if (!result) throw missing();
  return c.json({ closed: true });
});
type Order = {
  reference: string;
  amount: number;
  /** One percent of the contribution. Event tickets do not carry it. */
  service_fee_kobo: number;
  collection_id: string;
  checkout_id: string | null;
  checkout_url: string | null;
  provider_mode: string;
  review_reference: string | null;
};
const invalid = () =>
  new AppError(
    503,
    "PROVIDER_UNAVAILABLE",
    "Check this payment before transferring again. The provider could not confirm its status.",
  );
const conflict = () => new AppError(409, "CONFLICT", "Refresh and check this payment before continuing.");

/** Neither the local clock nor a browser callback proves a session has expired. */
async function inspectCheckout(env: Bindings, order: Pick<Order, "checkout_id" | "reference" | "amount">) {
  if (!order.checkout_id) throw invalid();
  const checkout = await getBachsCheckout(env, order.checkout_id);
  if (
    checkout.checkout_id !== order.checkout_id ||
    checkout.reference !== order.reference ||
    checkout.currency !== "NGN" ||
    !checkout.amount ||
    bachsNgnToKobo(checkout.amount) !== order.amount
  )
    throw invalid();
  const status = checkout.status.toLowerCase();
  const unpaid =
    checkout.charge == null &&
    checkout.payment_id == null &&
    (checkout.payment_status == null || String(checkout.payment_status).toLowerCase() === "unpaid");
  return { checkout, status, unpaid };
}

// Serialise replacement with receipt numbering. A delayed or concurrent request
// can only rotate the exact unpaid session for which Bachs supplied evidence.
async function renewCheckout(env: Bindings, order: Order, payer: string, campus: string, next: string) {
  const client = sqlClient(env);
  const [, renewed] = await client.transaction([
    client`select id from app_private.collections where id=${order.collection_id}::uuid for update`,
    client`with previous as (
      select o.* from app_private.contribution_orders o join app_private.collections f on f.id=o.collection_id
      where o.reference=${order.reference} and o.checkout_id=${order.checkout_id} and o.payer=${payer}::uuid
        and o.collection_id=${order.collection_id}::uuid and o.provider_mode=${mode(env)}
        and o.review_reference is null and f.institution_id=${campus}::uuid and not f.closed
        and o.amount=${order.amount} and o.amount=f.price*100+o.service_fee_kobo and f.owner<>o.payer
        and not exists(select 1 from app_private.campus_events e where e.collection_id=f.id and e.starts_at<=now())
        and not exists(select 1 from app_private.contribution_receipts r where r.reference=o.reference)
      for update of o
    ), rotated as (
      update app_private.contribution_orders o set reference=${next}, checkout_id=null, checkout_url=null, created_at=now()
      from previous p where o.reference=p.reference and o.checkout_id=p.checkout_id returning o.*
    ), archived as (
      insert into app_private.contribution_expired_checkouts
        (reference,collection_id,payer,provider_mode,amount,answers,checkout_id,checkout_url,created_at,replacement_reference,service_fee_kobo)
      select p.reference,p.collection_id,p.payer,p.provider_mode,p.amount,p.answers,p.checkout_id,p.checkout_url,p.created_at,n.reference,p.service_fee_kobo
      from previous p join rotated n using(collection_id,payer)
      returning replacement_reference
    ) select n.* from rotated n join archived a on n.reference=a.replacement_reference`,
  ]);
  const result = renewed?.[0] as Order | undefined;
  if (!result) throw conflict();
  return result;
}

contributionRoutes.post("/:id/pay", async (c) => {
  if (!enabled(c.env)) throw new AppError(503, "FEATURE_DISABLED", "Contribution checkout is not enabled.");
  const u = currentUser(c),
    db = database(c.env),
    key = id(c.req.param("id"));
  if (!u.universityId) throw missing();
  const v = await input(
    c,
    z
      .object({
        price: z.number().int(),
        totalKobo: z.number().int().positive().optional(),
        answers: z.array(z.string().trim().min(1).max(220)).max(20),
        replaceExpired: z
          .string()
          .regex(/^K1-C-[a-f0-9-]{36}$/)
          .optional(),
      })
      .strict(),
  );
  const form = firstRow(
    await db.execute<{ fields: Form["fields"]; price: number; service_fee_kobo: number }>(
      sql`select f.fields,f.price,coalesce(o.service_fee_kobo,f.price * 5) service_fee_kobo
        from app_private.collections f
        left join app_private.campus_events e on e.collection_id=f.id
        left join app_private.contribution_orders o on o.collection_id=f.id and o.payer=${u.id}::uuid and o.provider_mode=${mode(c.env)}
        where f.id=${key}::uuid and f.institution_id=${u.universityId}::uuid and f.owner<>${u.id}::uuid
          and not f.closed and (e.id is null or e.starts_at>now())`,
    ),
  );
  if (!form) throw missing();
  if (v.price !== form.price || !validResponses(form.fields, v.answers))
    throw new AppError(400, "BAD_REQUEST", "Check the form fields and amount before continuing.");
  const serviceFee = form.service_fee_kobo,
    total = form.price * 100 + serviceFee;
  if ((v.totalKobo ?? v.price * 100) !== total)
    throw new AppError(
      409,
      "CONFLICT",
      "Refresh to review the contribution and service fee. Update KampusOne if you can’t see the total.",
    );
  if (serviceFee > 0 && c.env.CONTRIBUTE_NEW_ORDERS_PAUSED === "true")
    throw new AppError(
      503,
      "FEATURE_DISABLED",
      "New contributions are paused. You can still verify an existing payment.",
    );
  const reference = "K1-C-" + crypto.randomUUID();
  let order = firstRow(
    await db.execute<Order>(sql`insert into app_private.contribution_orders(reference,collection_id,payer,amount,answers,provider_mode,service_fee_kobo)
 select ${reference},f.id,${u.id}::uuid,${total},${JSON.stringify(v.answers)}::jsonb,${mode(c.env)},${serviceFee}
 from app_private.collections f left join app_private.campus_events e on e.collection_id=f.id
 left join app_private.contribution_orders prior on prior.collection_id=f.id and prior.payer=${u.id}::uuid and prior.provider_mode=${mode(c.env)}
 where f.id=${key}::uuid and not f.closed and f.price=${v.price} and (e.id is null or e.starts_at>now())
 and ${serviceFee}=coalesce(prior.service_fee_kobo,f.price * 5)
 on conflict(collection_id,payer) do update set amount=contribution_orders.amount
 where contribution_orders.answers=excluded.answers and contribution_orders.amount=excluded.amount
 and contribution_orders.service_fee_kobo=excluded.service_fee_kobo and contribution_orders.provider_mode=excluded.provider_mode returning *`),
  );
  if (!order)
    throw new AppError(409, "CONFLICT", "You have an existing checkout. Check its status before continuing.");
  if (
    firstRow(
      await db.execute(sql`select 1 from app_private.contribution_receipts where reference=${order.reference}`),
    )
  )
    throw new AppError(409, "CONFLICT", "You have already paid. Refresh your receipt.");
  if (order.review_reference) throw invalid();
  if (v.replaceExpired && v.replaceExpired !== order.reference) throw conflict();
  if (order.checkout_id || order.checkout_url) {
    if (!order.checkout_id || !order.checkout_url) throw invalid();
    const { status, unpaid } = await inspectCheckout(c.env, order);
    if (status === "open" && unpaid && !v.replaceExpired) return c.json({ url: order.checkout_url });
    if (status !== "expired" || !unpaid) throw conflict();
    if (!v.replaceExpired)
      throw new AppError(409, "CONFLICT", "This checkout expired. Check payment before starting another.");
    order = await renewCheckout(c.env, order, u.id, u.universityId, reference);
  } else if (v.replaceExpired) throw conflict();
  const settings = await getBachsCheckoutSettings(c.env);
  if (settings.feePreference !== "org_pays" || !settings.bankTransferEnabled) throw invalid();
  const created = await createBachsCheckout(c.env, {
    email: u.email,
    amountKobo: order.amount,
    reference: order.reference,
    paymentMethodTypes: ["NGN_BANK_TRANSFER"],
    expiresInMinutes: 20,
    // The callback only resumes a signed-in screen. It does not certify a payment.
    successUrl: "https://links.kampusone.app/s/contribute/" + key,
    cancelUrl: "https://links.kampusone.app/s/contribute/" + key,
  });
  if (created.reference !== order.reference)
    throw new AppError(503, "PROVIDER_UNAVAILABLE", "Checkout reference mismatch.");
  const saved = firstRow(
    await db.execute(
      sql`update app_private.contribution_orders o set checkout_id=${created.checkoutId},checkout_url=${created.checkoutUrl}
        where reference=${order.reference} and (checkout_id is null or checkout_id=${created.checkoutId})
        and review_reference is null
        and not exists(select 1 from app_private.contribution_expired_checkouts where checkout_id=${created.checkoutId})
        and not exists(select 1 from app_private.contribution_receipts r where r.reference=o.reference)
        returning checkout_url as url`,
    ),
  );
  if (!saved) throw new AppError(409, "CONFLICT", "Refresh to check your payment.");
  return c.json(saved);
});
// Only the signed webhook and the payer's server-side recheck enter here.
// Serialize receipts per collection. Duplicate deliveries never consume numbers.
export async function reconcileContribution(env: Bindings, ref?: string, checkoutId?: string) {
  const db = database(env);
  const order = firstRow(
    await db.execute<Order>(
      sql`select * from app_private.contribution_orders where provider_mode=${mode(env)} and (${ref ?? null}::text is null or reference=${ref ?? null}) and (${checkoutId ?? null}::text is null or checkout_id=${checkoutId ?? null}) and (${ref ?? checkoutId ?? null}::text is not null)`,
    ),
  );
  if (!order) {
    const old = firstRow(
      await db.execute<Order>(sql`select * from app_private.contribution_expired_checkouts
      where provider_mode=${mode(env)} and (${ref ?? null}::text is null or reference=${ref ?? null})
      and (${checkoutId ?? null}::text is null or checkout_id=${checkoutId ?? null})
      and (${ref ?? checkoutId ?? null}::text is not null)`),
    );
    if (!old) return "ignored";
    const { status, unpaid } = await inspectCheckout(env, old);
    if (status === "expired" && unpaid) return "expired";
    // Never apply a late transfer to the replacement session or credit twice.
    await db.execute(sql`update app_private.contribution_orders o set review_reference=${old.reference}
        from app_private.contribution_expired_checkouts a where a.reference=${old.reference}
        and o.collection_id=a.collection_id and o.payer=a.payer and o.provider_mode=a.provider_mode
        and o.review_reference is null`);
    return "requires_review";
  }
  if (!order.checkout_id) throw new AppError(503, "PROVIDER_UNAVAILABLE", "Checkout registration is pending.");
  if (
    firstRow(
      await db.execute(sql`select 1 from app_private.contribution_receipts where reference=${order.reference}`),
    )
  )
    return "paid";
  if (order.review_reference) return "requires_review";
  const { checkout, status, unpaid } = await inspectCheckout(env, order);
  if (status === "expired" && unpaid) return "expired";
  if (status === "open" && unpaid) return "open";
  if (status !== "completed") return "pending";
  const pid = checkout.charge?.payment_id;
  if (!pid) throw invalid();
  const payment = await getBachsPayment(env, pid);
  if (
    !bachsPaymentMethodMatches("CHECKOUT_BANK_TRANSFER", payment.payment_method) ||
    payment.status.toLowerCase() !== "succeeded" ||
    payment.payment_id !== pid ||
    payment.checkout_id !== order.checkout_id ||
    payment.reference !== order.reference ||
    payment.currency !== "NGN" ||
    payment.merchant_bears_cost !== true ||
    payment.fees?.currency !== "NGN" ||
    !payment.fees.amount ||
    !payment.amount_paid ||
    bachsNgnToKobo(payment.amount_paid) !== order.amount ||
    bachsNgnToKobo(payment.amount) !== order.amount ||
    !payment.completed_at ||
    !Number.isFinite(Date.parse(payment.completed_at))
  )
    throw invalid();
  const fee = bachsNgnToKobo(payment.fees.amount);
  if (fee >= order.amount) throw invalid();
  const client = sqlClient(env);
  const [, , recorded] = await client.transaction([
    client`select id from app_private.collections where id=${order.collection_id}::uuid for update`,
    client`insert into app_private.contribution_receipts(reference,payment_id,collection_id,receipt_no,beneficiary,debit_clearing_kobo,credit_payable_kobo,credit_service_fee_kobo,fee_kobo,provider_paid_at)
  select o.reference,${pid},f.id,coalesce((select max(receipt_no) from app_private.contribution_receipts where collection_id=f.id),0)+1,f.owner,o.amount,f.price*100,o.service_fee_kobo,${fee},${payment.completed_at}::timestamptz
  from app_private.contribution_orders o join app_private.collections f on f.id=o.collection_id
  where o.reference=${order.reference} and o.checkout_id=${order.checkout_id} and o.review_reference is null
  and o.provider_mode=${mode(env)} and o.amount=${order.amount} and o.service_fee_kobo=${order.service_fee_kobo}
  and o.amount=f.price*100+o.service_fee_kobo
  and (o.service_fee_kobo=0 or o.service_fee_kobo=f.price*5 or (o.service_fee_kobo=f.price and not exists(select 1 from app_private.campus_events where collection_id=f.id)))
  on conflict(reference) do nothing`,
    client`select payment_id from app_private.contribution_receipts where reference=${order.reference}`,
  ]);
  if (recorded?.[0]?.payment_id !== pid) throw invalid();
  return "paid";
}
contributionRoutes.post("/:id/verify", async (c) => {
  const u = currentUser(c);
  const o = firstRow(
    await database(c.env).execute<{ reference: string }>(
      sql`select o.reference from app_private.contribution_orders o join app_private.collections f on f.id=o.collection_id where f.id=${id(c.req.param("id"))}::uuid and f.institution_id=${u.universityId}::uuid and o.payer=${u.id}::uuid and o.provider_mode=${mode(c.env)}`,
    ),
  );
  if (!o) throw missing();
  return c.json({ reference: o.reference, status: await reconcileContribution(c.env, o.reference) });
});
