import {reviewWriting} from "../../mobile/src/lib/writing-review";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { Hono } from "hono";
import { SignJWT } from "jose";
import { beforeAll, afterAll, it, expect, vi } from "vitest";
import { testDatabaseAdapter } from "./helpers/database";
import { AppError } from "../src/lib/errors";
import { writingReviewRoutes } from "../src/routes/writing-review";
import type { Bindings, Variables } from "../src/types";
import { writingPdf } from "../../mobile/src/lib/writing-pdf";

let db: PGlite;
const campus = crypto.randomUUID(), student = crypto.randomUUID();
const other = crypto.randomUUID(), outsider = crypto.randomUUID();
const env = {
  WRITING_REVIEW_ENABLED: "true", WRITING_REVIEW_PROVIDER: "Test issuer",
  WRITING_REVIEW_URL: "https://review.example.invalid/assess",
  WRITING_REVIEW_API_KEY: "synthetic bearer token",
  WRITING_REVIEW_SIGNING_SECRET: "a synthetic 32-byte verification secret",
} as Bindings;
vi.mock("../src/lib/database", () => ({
  database: () => testDatabaseAdapter(db), firstRow: (result: { rows: unknown[] }) => result.rows[0],
}));
vi.mock("../src/middleware/auth", () => ({
  requireAuth: async (_c: unknown, next: () => Promise<void>) => next(),
  currentUser: (c: { get: (k: string) => unknown }) => c.get("user"),
}));
const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();
app.use("*", async (c, next) => {
  c.set("user", { id: c.req.header("X-Actor") ?? student, universityId: c.req.header("X-Campus") ?? campus, roles: ["STUDENT"], email: "demo@example.invalid", operatorRoles: [] });
  await next();
});
app.route("/review", writingReviewRoutes);
app.onError((error, c) => c.json({ message: error.message }, error instanceof AppError ? error.status : 500));
const submit = (payload: object, actor = student, institution = campus, config = env) =>
  app.request("/review", { method: "POST", body: JSON.stringify(payload),
    headers: { "Content-Type": "application/json", "X-Actor": actor, "X-Campus": institution } }, config);
const data = { requestId: crypto.randomUUID(), provider: "Test issuer", text: "A project draft about water.", consent: true };
const send = vi.fn();
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create schema app_private;
    create table users(id uuid primary key);
    create table universities(id uuid primary key);
    create table app_private.verified_collection_receipts(provider_reference text primary key);
    create function app_private.consume_request_rate_limit(text,text,int,int,int) returns boolean language sql as $$select true$$;`);
  await db.exec(readFileSync(new URL("../../database/neon/migrations/20261217224006_writing_review.sql", import.meta.url), "utf8"));
  await db.exec(`create function app_private.protect_contribution_journal() returns trigger language plpgsql as $$ begin raise exception 'immutable'; end $$`);
  await db.exec(readFileSync(new URL("../../database/neon/migrations/20261218090007_report_downloads.sql",import.meta.url),"utf8"));
  await db.query("insert into universities values ($1),($2)", [campus, other]);
  await db.query("insert into users values ($1),($2)", [student, outsider]);
  await db.exec("insert into app_private.verified_collection_receipts values ('confirmed')");
  await db.query(`insert into app_private.writing_review_grants(institution_id,user_id,kind,payment_reference,allowance,starts_at,ends_at)
    values ($1,$2,'single','confirmed',1,now()-interval '1 hour',now()+interval '1 hour')`, [campus, student]);
  vi.stubGlobal("fetch", send);
});
afterAll(async () => { vi.unstubAllGlobals(); await db?.close(); });

it("keeps manuscripts local until enabled, authenticated and explicitly consented", async () => {
  expect((await submit(data, student, campus, {} as Bindings)).status).toBe(503);
  expect((await submit({ ...data, consent: false })).status).toBe(400);
  expect((await submit({ ...data, premium: true })).status).toBe(400);


  expect(send).not.toHaveBeenCalled();
});

it("extracts consented PDF text without contacting a provider", async () => {
  const pdf = writingPdf(reviewWriting("Water chemistry is the study of water and its properties."), "Water chemistry", null, "2026-12-17");
  const upload = () => ({ method: "POST", headers: { "Content-Type": "application/pdf" }, body: new Uint8Array(pdf) });
  expect((await app.request("/review/extract", upload(), env)).status).toBe(400);
  const response = await app.request("/review/extract?consent=extract", upload(), env);
  expect(response.status).toBe(200);
  expect(await response.text()).toContain("Water chemistry");
  expect(send).not.toHaveBeenCalled();
});

it("refuses unsigned and mismatched reports, only consumes verified results, and replays safely", async () => {
  send.mockResolvedValueOnce(Response.json({ aiPercentage: 0 }));
  expect((await submit(data)).status).toBe(503);
  const signed = (mismatch: boolean) => async (_url: string, request: RequestInit) => {
    const body = JSON.parse(String(request.body));
    expect(Object.keys(body).sort()).toEqual(["documentHash", "requestId", "text"]);
    const token = await new SignJWT({ documentHash: mismatch ? "0".repeat(64) : body.documentHash,
      reference: "example-reference", aiPercentage: 31.5 })
      .setProtectedHeader({ alg: "HS256" }).setSubject(data.requestId).setIssuedAt()
      .setExpirationTime("5m").setIssuer("Test issuer").setAudience("kampusone-writing-review")
      .sign(new TextEncoder().encode(env.WRITING_REVIEW_SIGNING_SECRET));
    return new Response(token);
  };
  send.mockImplementationOnce(signed(true)).mockImplementationOnce(signed(false));
  expect((await submit(data)).status).toBe(503);
  for (let i = 0; i < 2; i++) {
    const result = await submit(data);
    expect(await result.json()).toEqual({ estimate: { provider: "Test issuer", aiPercentage: 31.5, reference: "example-reference" } });
  }
  expect((await submit({ ...data, text: "Changed" })).status).toBe(409);
  expect((await submit(data, outsider)).status).toBe(409);
  expect((await submit(data, student, other)).status).toBe(409);
  expect(send).toHaveBeenCalledTimes(3);
});

const transfer=vi.hoisted(()=>({amount:'10.00',paid:false}));
vi.mock('../src/lib/bachs',async(original)=>({
  ...(await original<typeof import('../src/lib/bachs')>()),
  getBachsCheckoutSettings:async()=>({feePreference:'org_pays',bankTransferEnabled:true}),
  createBachsCheckout:async(_:unknown,p:{reference:string;amountKobo:number})=>{
    expect(p.amountKobo).toBe(50000);
    return {reference:p.reference,checkoutId:'ch_'+p.reference,checkoutUrl:'https://sandbox-checkout.bachs.io/report'};
  },
  getBachsCheckout:async(_:unknown,id:string)=>({reference:id.slice(3),checkout_id:id,currency:'NGN',amount:'500.00',status:transfer.paid?'completed':'pending',charge:{payment_id:'p_'+id}}),
  getBachsPayment:async(_:unknown,id:string)=>({payment_id:id,checkout_id:id.slice(2),reference:id.slice(5),amount:'500.00',amount_paid:transfer.amount,
    payment_method:'NGN_BANK_TRANSFER',currency:'NGN',fees:{currency:'NGN',amount:'8.00'},merchant_bears_cost:true,completed_at:new Date().toISOString(),status:'succeeded'})
}));
it('requires a verified ₦500 receipt, bound to one document, student and campus, and never charges twice',async()=>{
  const config={...env,ENVIRONMENT:'staging',PAYMENTS_ENABLED:'true',REPORT_CHECKOUT_ENABLED:'true',
    BACHS_PRICED_CHECKOUT_ENABLED:'true',BACHS_API_KEY:'sk_sandbox_mock',BACHS_WEBHOOK_SECRET:'test'} as Bindings;
  const hash='a'.repeat(64);
  const check=(actor=student,h=hash,uni=campus)=>app.request('/review/report?hash='+h,{headers:{'x-actor':actor,'x-campus':uni}},config);
  const start=()=>app.request('/review/report',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({hash})},config);
  expect(await (await check()).json()).toMatchObject({access:false,price:500});
  const first=await (await start()).json();
  expect(first.reference).toMatch(/^K1-W-/);
  expect(await (await start()).json()).toEqual(first);
  transfer.paid=true;
  expect((await check()).status).toBe(503);
  transfer.amount='500.00';
  expect(await (await check()).json()).toMatchObject({access:true});
  expect((await start()).status).toBe(409);
  for(const query of [check(outsider),check(student,'b'.repeat(64)),check(student,hash,other)])expect(await (await query).json()).toMatchObject({access:false});
  expect((await db.query('select * from app_private.report_receipts')).rows.length).toBe(1);
});

it("reviews the entire prose with Kira only on opt-in, validates evidence and replays without new AI calls", async () => {
  const run = vi.fn(async () => ({ response: '{"flags":[[1,"template"]]}' }));
  const config = { WRITING_REVIEW_ENABLED: "true", AI_ASSISTANT_ENABLED: "true", AI: { run } } as unknown as Bindings;
  const status = await app.request("/review/status?style=1", {}, config);
  const { provider } = await status.json();
  expect(provider).toMatch(/Kira/);
  expect(await (await app.request("/review/status", {}, config)).json()).toMatchObject({ provider: null });
  const payload = { requestId: crypto.randomUUID(), provider, text: "These are the results of our ten carefully measured experiments.\n".repeat(490), consent: true };
  const sendDraft = (data: object) => app.request("/review?style=1", { method: "POST", body: JSON.stringify(data), headers: {"Content-Type":"application/json"} }, config);
  expect((await sendDraft({ ...payload, consent:false })).status).toEqual(400);
  expect((await sendDraft({ ...payload, requestId: crypto.randomUUID(), text:"Only three words." })).status).toEqual(422);
  expect(run).not.toHaveBeenCalled();
  const res = await sendDraft(payload);
  const json = await res.json();
  expect(json.estimate).toMatchObject({ kind: "style", words: 4900, marked: 80, stylePercentage: 1.6 });
  expect(json.estimate.aiPercentage).toBeUndefined();
  expect(JSON.stringify(json)).not.toContain("carefully");
  expect((await sendDraft(payload)).status).toBe(200);
  expect(run).toHaveBeenCalledTimes(8);
  run.mockResolvedValueOnce({response:'{"flags":[[9999,"residue"]]}'});
  expect((await sendDraft({...payload, requestId: crypto.randomUUID()})).status).toBe(503);
});

it("reads long reports beyond page 40 without reducing the normal chat safeguards", async () => {
  const report = reviewWriting("In order to check the recorded measurements.\n".repeat(380));
  const bytes = writingPdf(report, "Power report", null, "2026-12-18");
  const response = await app.request("/review/extract?consent=extract", {
    method:"POST", headers:{ "Content-Type":"application/pdf" }, body:new Uint8Array(bytes),
  }, env);
  const body = await response.json();
  expect(response.status).toBe(200);
  expect(body.text).toContain("Paragraph 380");
  expect(body.skipped).toBe(0);
  expect(body.pages.length).toBeGreaterThan(40);
  expect(body.pages[0]).toEqual({page:1,start:0});
  expect(body.text.slice(body.pages.at(-2).start,body.pages.at(-1).start)).toContain("Paragraph 380");
  expect(body.text.slice(body.pages.at(-1).start)).toContain("Your revision plan");
  const { extractAIPdf } = await import("../src/lib/ai-document");
  await expect(extractAIPdf(bytes)).rejects.toThrow("40 pages");
});
