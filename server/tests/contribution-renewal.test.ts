import { beforeAll, afterAll, it, vi, expect } from "vitest";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { Hono } from "hono";
import { PGlite } from "@electric-sql/pglite";
import { testDatabaseAdapter, testSqlClient } from "./helpers/database";
import { AppError } from "../src/lib/errors";
import { contributionRoutes } from "../src/routes/contribute";
import { paymentRoutes } from "../src/routes/payments";

const uid = () => crypto.randomUUID();
const institution = uid(),
  owner = uid(),
  payer = uid();
let db: PGlite;
vi.mock("../src/lib/database", () => ({
  database: () => testDatabaseAdapter(db),
  sqlClient: () => testSqlClient(db),
  firstRow: (r: { rows: unknown[] }) => r.rows[0],
}));
vi.mock("../src/middleware/auth", async (original) => ({
  ...(await original<typeof import("../src/middleware/auth")>()),
  currentUser: () => ({
    id: payer,
    universityId: institution,
    email: "payer@example.invalid",
    roles: ["STUDENT"],
  }),
}));
const app = new Hono().route("/collections", contributionRoutes).route("/payments", paymentRoutes);
app.onError((error, c) => c.json({ error: error.message }, error instanceof AppError ? error.status : 500));
const env = {
  ENVIRONMENT: "staging",
  PAYMENTS_ENABLED: "true",
  BACHS_PRICED_CHECKOUT_ENABLED: "true",
  CONTRIBUTE_CHECKOUT_ENABLED: "true",
  BACHS_API_KEY: "sk_sandbox_fakesessions",
  BACHS_WEBHOOK_SECRET: "local-test-signature-secret",
};
// Event tickets and contributions both collect a disclosed 5% charge on top.
const intent = { price: 2300, answers: ["Chidi"], totalKobo: 241500 };
const withFee = { ...intent };
type Session = {
  reference: string;
  checkout_id: string;
  checkout_url: string;
  status: string;
  amount: string;
  currency: string;
  payment_status?: string;
  charge?: { payment_id: string } | null;
};
const sessions = new Map<string, Session>();
const created: string[] = [];
let feePreference = "org_pays",
  loseNextResponse = false,
  wrongPayment = false;
let wrongCheckout: Partial<Session> = {};

// Exercise the actual Bachs HTTP adapter and signature verification. Only the
// network is stubbed and no access to a provider account is required.
async function bachs(url: string, init: RequestInit) {
  const { origin, pathname } = new URL(url);
  expect(origin).toBe("https://sandbox-api.bachs.io");
  const headers = new Headers(init.headers);
  expect(headers.get("Authorization")).toBe("Bearer " + env.BACHS_API_KEY);
  if (pathname === "/v1/accounts/checkout/settings")
    return Response.json({
      fee_preference: feePreference,
      enabled_payment_methods: { NGN_BANK_TRANSFER: { enabled: true } },
    });
  if (pathname === "/v1/checkout-sessions" && init.method === "POST") {
    const request = JSON.parse(String(init.body));
    expect([{ amount: "2415.00", currency: "NGN" }]).toContainEqual(request.pricing);
    expect(request.customer.email).toBe("payer@example.invalid");
    expect(request.payment_method_types).toEqual(["NGN_BANK_TRANSFER"]);
    expect(request.expires_in_minutes).toBe(20);
    expect(request.success_url).toBe(request.cancel_url);
    expect(headers.get("Idempotency-Key")).toBe(request.reference);
    created.push(request.reference);
    const id = "co_" + request.reference;
    if (!sessions.has(id))
      sessions.set(id, {
        ...request.pricing,
        checkout_id: id,
        checkout_url: "https://sandbox-checkout.bachs.io/" + id,
        reference: request.reference,
        status: "open",
        payment_status: "unpaid",
      });
    if (loseNextResponse) {
      loseNextResponse = false;
      throw Error("response lost after creation");
    }
    return Response.json(sessions.get(id));
  }
  const id = pathname.split("/").at(-1)!;
  if (pathname.startsWith("/v1/checkout-sessions/"))
    return Response.json({ ...sessions.get(id), ...wrongCheckout });
  if (pathname.startsWith("/v1/payments/")) {
    const current = sessions.get(id.slice(4))!;
    return Response.json({
      payment_id: id,
      checkout_id: current.checkout_id,
      reference: current.reference,
      status: "succeeded",
      currency: "NGN",
      amount: current.amount,
      amount_paid: wrongPayment ? "22.50" : current.amount,
      payment_method: "NGN_BANK_TRANSFER",
      merchant_bears_cost: true,
      fees: { currency: "NGN", amount: "12.50" },
      completed_at: new Date().toISOString(),
    });
  }
  throw Error("unexpected request");
}
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create schema app_private;
    create table public.universities(id uuid primary key);
    create table public.users(id uuid primary key);
    create table public.profiles(user_id uuid primary key, university_id uuid, display_name text, deleted_at timestamptz);
  `);
  for (const migration of [
    "20261217183000_campus_tools.sql",
    "20261217224005_events.sql",
    "20261218090006_contribution_retries.sql",
    "20261222090006_contribution_service_fee.sql",
  ])
    await db.exec(
      readFileSync(new URL("../../database/neon/migrations/" + migration, import.meta.url), "utf8"),
    );
  // Isolated contribution fixture has no Kira or payout tables.
  const prices = readFileSync(new URL("../../database/neon/migrations/20261231140003_creator_prices.sql",import.meta.url),"utf8");
  await db.exec(prices.slice(prices.indexOf("-- Legacy zero-fee"),prices.indexOf("create or replace function")));
  await db.query("insert into public.universities(id) values($1)", [institution]);
  for (const [i, id] of [owner, payer].entries()) {
    await db.query("insert into public.users(id) values($1)", [id]);
    await db.query(
      "insert into public.profiles(user_id,university_id,display_name) values($1,$2,$3)",
      [id, institution, "Person " + i],
    );
  }
  vi.stubGlobal("fetch", bachs);
}, 60000);
afterAll(async () => {
  vi.unstubAllGlobals();
  await db?.close();
});
async function collection(event = false) {
  const id = uid();
  await db.query(
    "insert into app_private.collections(id,institution_id,owner,title,price,fields,request_id) values($1,$2,$3,'Admission',2300,$4,gen_random_uuid())",
    [id, institution, owner, JSON.stringify([{ label: "Full name", type: "text", options: [] }])],
  );
  if (event)
    await db.query(
      "insert into app_private.campus_events(id,institution_id,owner,request_id,request_hash,title,description,venue,starts_at,photos,collection_id) values(gen_random_uuid(),$1,$2,gen_random_uuid(),'abc','Open mic','Music','Hall',now()+interval '1 day','[]',$3)",
      [institution, owner, id],
    );
  return id;
}
async function post(id: string, body: object = {}, action = "pay") {
  return app.request(
    "/collections/" + id + "/" + action,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
    env,
  );
}
async function form(id: string) {
  return (
    (await (await app.request("/collections/" + id, {}, env)).json()) as {
      form: {
        reference: string;
        receipt_no: number;
        checkout_url: string;
        has_checkout: boolean;
        answers: string[];
      };
    }
  ).form;
}
async function begin(id: string, body: object = intent) {
  const response = await post(id, body);
  expect(response.status, await response.clone().text()).toBe(200);
  return sessions.get("co_" + (await form(id)).reference)!;
}
function complete(session: Session) {
  session.status = "completed";
  session.payment_status = "paid";
  session.charge = { payment_id: "pay_" + session.checkout_id };
}
async function webhook(session: Session, signature = true) {
  const body = JSON.stringify({
    id: "evt_" + session.checkout_id,
    type: "checkout.completed",
    data: { checkout_id: session.checkout_id, reference: session.reference, amount: "0.01" },
  });
  const t = Math.floor(Date.now() / 1000).toString();
  const mac = createHmac("sha256", env.BACHS_WEBHOOK_SECRET)
    .update(t + "." + body)
    .digest("hex");
  return app.request(
    "/payments/bachs/webhook",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Bachs-Signature-V2": "t=" + t + ",v1=" + (signature ? mac : "0".repeat(64)),
      },
      body,
    },
    env,
  );
}
it("rejects a missing or stale service charge before opening checkout", async()=>{
  const id=await collection();
  const count=created.length;
  expect((await post(id,{...intent,totalKobo:undefined})).status).toBe(409);
  expect((await post(id,{...intent,totalKobo:232300})).status).toBe(409);
  expect(created).toHaveLength(count);
});
it("reuses a live checkout and refuses ambiguous or mismatched expiration evidence", async () => {
  const id = await collection(),
    old = await begin(id, withFee);
  const confirm = { ...withFee, replaceExpired: old.reference };
  const count = created.length;
  expect(await (await post(id, withFee)).json()).toEqual({ url: old.checkout_url });
  expect((await post(id, confirm)).status).toBe(409);
  old.status = "expired";
  expect((await post(id, withFee)).status).toBe(409);
  expect(await (await post(id, {}, "verify")).json()).toEqual({ status: "expired", reference: old.reference });
  for (const bad of [
    { reference: "K1-C-" + uid() },
    { checkout_id: "co_othercheckout" },
    { currency: "USD" },
    { amount: "230.00" },
    { status: "pending" },
    { status: "failed" },
    { payment_status: "paid" },
    { charge: { payment_id: "pay_inflight" } },
  ]) {
    wrongCheckout = bad;
    expect([409, 503]).toContain((await post(id, confirm)).status);
  }
  wrongCheckout = {};
  expect((await post(id, { ...confirm, answers: ["Ada"] })).status).toBe(409);
  expect((await form(id)).reference).toBe(old.reference);
  expect(created.length).toBe(count);
  await db.query("update app_private.collections set closed=true where id=$1", [id]);
  expect((await post(id, confirm)).status).toBe(404);
});
it("rotates a paid event checkout once, archives the former attempt, and verifies signed payment exactly once", async () => {
  const id = await collection(true),
    old = await begin(id);
  expect(await form(id)).toMatchObject({ has_checkout: true, checkout_url: null });
  old.status = "expired";
  const confirm = { ...intent, replaceExpired: old.reference };
  const count = created.length;
  const requests = await Promise.all([post(id, confirm), post(id, confirm)]);
  expect(requests.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(created.length).toBe(count + 1);
  const active = await form(id);
  expect(active.reference).not.toBe(old.reference);
  expect(active.answers).toEqual(intent.answers);
  const history = await db.query(
    "select * from app_private.contribution_expired_checkouts where collection_id=$1",
    [id],
  );
  expect(history.rows).toHaveLength(1);
  expect(history.rows[0]).toMatchObject({
    reference: old.reference,
    checkout_id: old.checkout_id,
    checkout_url: old.checkout_url,
    answers: intent.answers,
    replacement_reference: active.reference,
  });
  await expect(
    db.query("delete from app_private.contribution_expired_checkouts where collection_id=$1", [id]),
  ).rejects.toThrow();
  const replacement = sessions.get("co_" + active.reference)!;
  expect(await (await webhook(old)).json()).toEqual({ status: "expired" });
  expect((await webhook(replacement, false)).status).toBe(401);
  expect((await webhook(replacement)).status).toBe(503);
  complete(replacement);
  wrongPayment = true;
  expect((await webhook(replacement)).status).toBe(503);
  wrongPayment = false;
  expect((await form(id)).receipt_no).toBeNull();
  const results = await Promise.all([webhook(replacement), webhook(replacement), post(id, {}, "verify")]);
  for (const result of results) expect(await result.json()).toMatchObject({ status: "paid" });
  const receipts = await db.query("select * from app_private.contribution_receipts where collection_id=$1", [
    id,
  ]);
  expect(receipts.rows).toHaveLength(1);
  expect(receipts.rows[0]).toMatchObject({
    receipt_no: 1,
    reference: active.reference,
    debit_clearing_kobo: 241500,
    credit_service_fee_kobo: 11500,
    credit_payable_kobo: 230000,
    fee_kobo: 1250,
    beneficiary: owner,
  });
  expect((await post(id, intent)).status).toBe(409);
  expect((await form(id)).receipt_no).toBe(1);
});
it("retries a lost provider response with the same idempotency key and blocks a closed event", async () => {
  const id = await collection(true);
  feePreference = "customer_pays";
  expect((await post(id, intent)).status).toBe(503);
  feePreference = "org_pays";
  loseNextResponse = true;
  expect((await post(id, intent)).status).toBe(503);
  const current = await begin(id);
  expect(created.slice(-2)).toEqual([current.reference, current.reference]);
  current.status = "expired";
  await db.query(
    "update app_private.campus_events set starts_at=now()-interval '1 second' where collection_id=$1",
    [id],
  );
  expect((await post(id, { ...intent, replaceExpired: current.reference })).status).toBe(404);
  expect((await form(id)).reference).toBe(current.reference);
});
it("flags a conflicting late payment against an archived session for manual review", async () => {
  const id = await collection(),
    old = await begin(id, withFee);
  old.status = "expired";
  expect((await post(id, { ...withFee, replaceExpired: old.reference })).status).toBe(200);
  complete(old);
  expect(await (await webhook(old)).json()).toEqual({ status: "requires_review" });
  expect(await (await post(id, {}, "verify")).json()).toMatchObject({ status: "requires_review" });
  expect((await post(id, withFee)).status).toBe(503);
  expect((await form(id)).receipt_no).toBeNull();
});
