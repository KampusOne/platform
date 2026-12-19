import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { Hono } from "hono";
import type { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import {
  createTestDatabase,
  testDatabaseAdapter,
  testSqlClient,
} from "./helpers/database";
import { payoutSetupRoutes } from "../src/routes/payout-setup";
import { createSession } from "../src/services/sessions";
import { compareBankName } from "../src/lib/payout-provider";
import {decryptBankDetails,type BankEnvelope} from '../src/lib/bank-envelope';
import { AppError } from "../src/lib/errors";
import type { Bindings, Variables } from "../src/types";
let db: PGlite;
vi.mock("../src/lib/database", () => ({
  database: () => testDatabaseAdapter(db),
  sqlClient: () => testSqlClient(db),
  firstRow: (r: { rows: unknown[] }) => r.rows[0],
}));
const uuid = (n: number) =>
  `80000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const owner = uuid(1),
  reviewer = uuid(2),
  foreign = uuid(3),
  school = uuid(10),
  otherSchool = uuid(11),
  application = uuid(20),
  profile = uuid(21),
  document = uuid(22),
  portrait = uuid(23);
const env = {
  ENVIRONMENT: "local",
  UNIFIED_SCHEMA_READY: "true",
  ALLOWED_ORIGINS: "https://app.example.invalid",
  JWT_SECRET: "test-signing-key-never-for-production-123456789",
  KYC_FINGERPRINT_SECRET: "test-identity-secret-never-for-production-123456789",
  PAYMENTS_ENABLED: "true",
  PAYSTACK_SECRET_KEY: "sk_test_never-a-real-key",
} as Bindings;
const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();
app.route("/v1/payout-setup", payoutSetupRoutes);
app.onError((e, c) =>
  e instanceof AppError
    ? c.json({ error: { code: e.code, message: e.message } }, e.status)
    : c.json({ error: { message: e.message } }, 500),
);
const tokens = new Map<string, string>();
function request(path: string, method = "GET", body?: unknown, actor = owner) {
  return app.request(
    "https://api.example.invalid/v1/payout-setup" + path,
    {
      method,
      headers: {
        Authorization: `Bearer ${tokens.get(actor)}`,
        "Content-Type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
    env,
  );
}
async function payload(r: Response, status = 200) {
  const data = await r.json();
  expect({
    status: r.status,
    ...(r.status !== status ? { data } : {}),
  }).toEqual({ status });
  return data;
}
const details = (id: number) => ({
  agentProfileId: profile,
  bankCode: "058",
  accountNumber: "0123456789",
  requestId: uuid(id),
  authorizedAccount: true,
});
function provider(bankName = "ADA TEST") {
  const fetch = vi.fn(async (url: string) =>
    url.includes("/bank/resolve")
      ? Response.json({
          status: true,
          data: { account_number: "0123456789", account_name: bankName },
        })
      : Response.json({
          status: true,
          data: {
            recipient_code: "RCP_testreference",
            active: true,
            details: {
              bank_code: "058",
              bank_name: "Test Bank",
              account_number: "0123456789",
            },
          },
        }),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
beforeAll(async () => {
  db = await createTestDatabase();
  await db.exec(
    readFileSync(
      new URL(
        "../../database/neon/migrations/20260921160000_payout_setup.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  await db.exec(readFileSync(new URL("../../database/neon/migrations/20261013205000_bachs_bank_details.sql",import.meta.url),"utf8"));
  for (const id of [school, otherSchool])
    await db.query(
      "insert into public.universities(id,name,slug,updated_at) values($1::uuid,'Test School '||$1::text,$1::text,now())",
      [id],
    );
  for (const [i, id] of [owner, reviewer, foreign].entries()) {
    await db.query(
      "insert into public.users(id,email,password_hash,email_verified_at,updated_at) values($1,$2,'test-only',now(),now())",
      [id, `payout${i}@example.invalid`],
    );
    await db.query("insert into public.profiles(id,user_id,university_id,username,display_name,updated_at) values($1::uuid,$1::uuid,$2::uuid,'fixture_'||right(replace($1::text,'-',''),12),'Fixture owner',now()) on conflict(user_id) do update set university_id=excluded.university_id",[id,i===2?otherSchool:school]);
    const s = await createSession(env, {
      id,
      email: `payout${i}@example.invalid`,
      roles: ["STUDENT"],
      operatorRoles: [],
      universityId: i === 2 ? otherSchool : school,
    });
    tokens.set(id, s.accessToken);
  }
  await db.query(
    "insert into app_private.staff_access(user_id,permissions,university_ids,updated_by) values($1,ARRAY['finance.review'],ARRAY[$3::uuid],$1),($2,ARRAY['finance.review'],ARRAY[$4::uuid],$1)",
    [reviewer, foreign, school, otherSchool],
  );
  await db.query(
    "insert into public.agent_applications(id,university_id,user_id,agent_type,display_name,phone_e164,statement,status,legal_name,kyc_status,phone_verified_at,terms_accepted_at) values($1,$2,$3,'VENDOR','Test shop','+2348000000001','This application is a test fixture for bank account verification.','APPROVED','Ada Test','MANUALLY_VERIFIED',now(),now())",
    [application, school, owner],
  );
  await db.query(
    "insert into public.agent_profiles(id,university_id,user_id,application_id,agent_type,display_name,verified_at) values($1,$2,$3,$4,'VENDOR','Test shop',now())",
    [profile, school, owner, application],
  );
  for (const id of [document, portrait])
    await db.query(
      "insert into public.media_objects(id,owner_user_id,institution_id,kind,object_key,content_type,size_bytes,original_name) values($1::uuid,$2,$3,'kyc',$1::text,'image/jpeg',10,'fixture')",
      [id, owner, school],
    );
  await db.query(
    "insert into public.agent_application_details(application_id,birth_date,is_student,identity_document_id,portrait_document_id,terms_version) values($1,'2000-01-01',false,$2,$3,'test-only')",
    [application, document, portrait],
  );
  await db.query(
    "insert into app_private.verified_people(user_id,identity_fingerprint,verified_by) values($1,'test-only-fingerprint',$2)",
    [owner, reviewer],
  );
}, 60000);
afterEach(() => vi.unstubAllGlobals());
afterAll(async () => {
  await db?.close();
});
describe("requirements 215–224: payout setup without money movement", () => {
  it("treats name ordering as a signal and divergent names as requiring review", () => {
    expect(compareBankName("Ada Test", "TEST ADA")).toBe("REORDERED");
    expect(compareBankName("Ada Test", "Ada Test")).toBe("EXACT");
    expect(compareBankName("Ada Test", "Different Person")).toBe(
      "REVIEW_REQUIRED",
    );
    expect(compareBankName("Ada Test", "A Test")).toBe("REVIEW_REQUIRED");
  });
  it("denies another user before calling a provider", async () => {
    const fetch = provider();
    await payload(await request("/resolve", "POST", details(40), foreign), 403);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("resolves and tokenizes, stores only the masked suffix, and requires ownership review", async () => {
    const fetch = provider();
    const data = await payload(
      await request("/resolve", "POST", details(41)),
      201,
    );
    expect(data.account).toMatchObject({
      status: "PENDING_REVIEW",
      name_match: "EXACT",
      account_name: "ADA TEST",
      account_last4: "6789",
    });
    expect(JSON.stringify(data)).not.toContain("0123456789");
    expect(data.account.recipient_code).toBeUndefined();
    const rows = (
      await db.query(
        "select * from app_private.payout_account_setups where id=$1",
        [uuid(41)],
      )
    ).rows;
    expect(JSON.stringify(rows)).not.toContain("0123456789");
    expect(
      (
        await db.query(
          "select bank_status from public.agent_applications where id=$1",
          [application],
        )
      ).rows[0],
    ).toMatchObject({ bank_status: "PENDING" });
    expect(fetch.mock.calls.map((c) => new URL(String(c[0])).pathname)).toEqual(
      ["/bank/resolve", "/transferrecipient"],
    );
    const repeated = await payload(
      await request("/resolve", "POST", details(41)),
    );
    expect(repeated.account.id).toBe(uuid(41));
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("requires tenant scope and ownership evidence for approval", async () => {
    await payload(
      await request(
        `/${uuid(41)}/review`,
        "POST",
        {
          decision: "APPROVED",
          reason: "Independent evidence inspected",
          ownershipConfirmed: true,
        },
        foreign,
      ),
      403,
    );
    await payload(
      await request(
        `/${uuid(41)}/review`,
        "POST",
        { decision: "APPROVED", reason: "Independent evidence inspected" },
        reviewer,
      ),
      400,
    );
    await payload(
      await request(
        `/${uuid(41)}/review`,
        "POST",
        {
          decision: "APPROVED",
          reason: "Independent account ownership evidence inspected",
          ownershipConfirmed: true,
        },
        reviewer,
      ),
    );
    expect(
      (
        await db.query(
          "select bank_status from public.agent_applications where id=$1",
          [application],
        )
      ).rows[0],
    ).toMatchObject({ bank_status: "PENDING" });
    const approved = await payload(
      await request("/review?status=APPROVED", "GET", undefined, reviewer),
    );
    expect(approved.accounts[0].payout_eligible).toBe(false);
    expect(
      (
        await payload(
          await request("/review?status=APPROVED", "GET", undefined, foreign),
        )
      ).accounts,
    ).toEqual([]);
  });
  it("keeps mismatched bank names pending for explicit reasoned review", async () => {
    provider("DIFFERENT PERSON");
    const data = await payload(
      await request("/resolve", "POST", details(42)),
      201,
    );
    expect(data.account.name_match).toBe("REVIEW_REQUIRED");
    await payload(
      await request(
        `/${uuid(42)}/review`,
        "POST",
        {
          decision: "REJECTED",
          reason:
            "Ownership evidence does not establish the submitted business account.",
        },
        reviewer,
      ),
    );
    const own = await payload(await request(""));
    expect(own.profiles[0].account.status).toBe("REJECTED");
    expect(own.profiles[0].account.review_note).toContain("Ownership evidence");
  });
  it("only marks live reviewed accounts eligible and rechecks full KYC", async () => {
    env.PAYSTACK_SECRET_KEY = "sk_live_test-fixture-only";
    provider();
    await payload(await request("/resolve", "POST", details(43)), 201);
    await payload(
      await request(
        `/${uuid(43)}/review`,
        "POST",
        {
          decision: "APPROVED",
          reason:
            "Independent ownership evidence confirmed for the verified person.",
          ownershipConfirmed: true,
        },
        reviewer,
      ),
    );
    let approved = await payload(
      await request("/review?status=APPROVED", "GET", undefined, reviewer),
    );
    expect(approved.accounts[0].payout_eligible).toBe(true);
    await db.query(
      "update public.media_objects set deleted_at=now() where id=$1",
      [document],
    );
    approved = await payload(
      await request("/review?status=APPROVED", "GET", undefined, reviewer),
    );
    expect(approved.accounts[0].payout_eligible).toBe(false);
    await db.query(
      "update public.media_objects set deleted_at=null where id=$1",
      [document],
    );
  });
  it("preserves an approved destination when provider resolution fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          Response.json(
            { status: false, message: "sensitive provider detail 0123456789" },
            { status: 500 },
          ),
        ),
    );
    const result = await payload(
      await request("/resolve", "POST", details(44)),
      503,
    );
    expect(JSON.stringify(result)).not.toContain("0123456789");
    expect((await payload(await request(""))).profiles[0].account.id).toBe(
      uuid(43),
    );
  });
  it("blocks changes while a payout is reserved", async () => {
    const fetch = provider();
    await db.query(
      "insert into public.payout_requests(id,university_id,agent_profile_id,requested_by_user_id,amount_kobo) values($1,$2,$3,$4,10000)",
      [uuid(80), school, profile, owner],
    );
    await payload(await request("/resolve", "POST", details(45)), 409);
    expect(fetch).not.toHaveBeenCalled();
    // An older/manual path may have left a pending review beside a live payout.
    await db.query(
      "update app_private.payout_account_setups set status='PENDING_REVIEW' where id=$1",
      [uuid(43)],
    );
    await payload(
      await request(
        `/${uuid(43)}/review`,
        "POST",
        {
          decision: "APPROVED",
          reason: "Independent evidence inspected again",
          ownershipConfirmed: true,
        },
        reviewer,
      ),
      409,
    );
    expect(
      (
        await db.query(
          "select status from app_private.payout_account_setups where id=$1",
          [uuid(43)],
        )
      ).rows[0],
    ).toMatchObject({ status: "PENDING_REVIEW" });
  });
  it("caches a paginated bank list and throttles repeated requests", async () => {
    const fetch = vi.fn(async (url: string) =>
      Response.json({
        status: true,
        data: [
          {
            code: url.includes("next=") ? "044" : "058",
            name: "Fixture Bank",
            active: true,
          },
        ],
        meta: { next: url.includes("next=") ? null : "page2" },
      }),
    );
    vi.stubGlobal("fetch", fetch);
    expect((await payload(await request("/banks"))).banks).toHaveLength(2);
    for (let i = 0; i < 19; i++) await payload(await request("/banks"));
    await payload(await request("/banks"), 429);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
describe('Bachs bank verification and dashboard editing',()=>{
 const platform='acct_platform_fixture',recipient='acct_recipient_fixture',destination='pd_bank_fixture_01';
 let connect=false;
 function bachs(number='0123456789',usable=true){
  const fetch=vi.fn(async(url:string,init?:RequestInit)=>{
   const path=new URL(url).pathname;
   if(path==='/v1/reference/banks')return Response.json({country:'NG',banks:[{code:'058',name:'Fixture Bank'}]});
   if(path==='/v1/misc/bank-accounts/resolve'){
    const body=JSON.parse(String(init?.body));
    return Response.json({resolved:true,account_number:body.account_number,account_name:'ADA TEST'});
   }
   if(path==='/v1/accounts/me')return Response.json({id:platform,enabled_capabilities:connect?['connect','payouts']:['payouts']});
   if(path==='/v1/accounts'&&init?.method==='POST')return Response.json({id:recipient,parent_organization_id:platform});
   if(path==='/v1/accounts/'+recipient)return Response.json({id:recipient,parent_organization_id:platform,capabilities:{transfers:{status:'active'},payouts:{status:usable?'active':'restricted'}}});
   if(path==='/v1/payouts/destinations')return Response.json({items:[{id:destination,currency:'NGN',account_number:number,account_name:'ADA TEST',bank_code:'058',is_usable:usable}]});
   throw Error('Unexpected Bachs endpoint: '+path);
  });
  vi.stubGlobal('fetch',fetch);return fetch;
 }
 beforeAll(async()=>{
  env.ENVIRONMENT='production';env.BACHS_PRICED_CHECKOUT_ENABLED='true';env.BACHS_API_KEY='sk_live_bachs_fixture';env.KYC_ENCRYPTION_KEY='74'.repeat(32);
  await db.query("update public.payout_requests set status='REJECTED' where id=$1",[uuid(80)]);
  await db.exec("update app_private.request_rate_limits set window_started_at=now()-interval '2 days',blocked_until=null where scope in('PAYOUT_ACCOUNT','PAYOUT_BANK_LIST','PAYOUT_NAME_LOOKUP')");
 });
 it('loads Bachs Nigerian banks and resolves the name before saving',async()=>{
  const fetch=bachs();
  expect((await payload(await request('/banks'))).banks).toEqual([{code:'058',name:'Fixture Bank'}]);
  expect(await payload(await request('/account-name','POST',{agentProfileId:profile,bankCode:'058',accountNumber:'0123456789',authorizedAccount:true}))).toEqual({accountName:'ADA TEST'});
  expect(fetch.mock.calls.every(c=>new URL(String(c[0])).host==='api.bachs.io')).toBe(true);
  expect((await db.query('select id from app_private.payout_account_setups where provider=\'BACHS\'')).rows).toHaveLength(0);
 });
 it('denies another campus and an unauthorized lookup before contacting Bachs',async()=>{
  const fetch=bachs(),body={agentProfileId:profile,bankCode:'058',accountNumber:'0123456789',authorizedAccount:true};
  await payload(await request('/account-name','POST',body,foreign),403);
  await payload(await request('/account-name','POST',{...body,authorizedAccount:false}),400);
  expect(fetch).not.toHaveBeenCalled();
 });
 it('saves encrypted bank details while Connect is disabled and replays without duplication',async()=>{
  connect=false;const fetch=bachs();
  const saved=await payload(await request('/resolve','POST',details(100)),201);
  expect(saved.account).toMatchObject({provider:'BACHS',status:'PENDING_PROVIDER',account_name:'ADA TEST',account_last4:'6789'});
  expect(JSON.stringify(saved)).not.toContain('0123456789');expect(saved.account.bank_details_envelope).toBeUndefined();
  const row=(await db.query<{bank_details_envelope:BankEnvelope}>('select bank_details_envelope from app_private.payout_account_setups where id=$1',[uuid(100)])).rows[0];
  expect(JSON.stringify(row)).not.toContain('0123456789');
  expect((await decryptBankDetails(env,row.bank_details_envelope,owner,school,uuid(100))).accountNumber).toBe('0123456789');
  expect((await payload(await request('/resolve','POST',details(100)))).account.id).toBe(uuid(100));
  expect(fetch).toHaveBeenCalledTimes(1);
  const own=await payload(await request(''));
  expect(fetch.mock.calls[0]?.[0]).toContain('/v1/misc/bank-accounts/resolve');expect(own.profiles[0].account.id).toBe(uuid(100));
 });
 it('shows the Connect activation blocker and leaves bank approval pending',async()=>{
  const fetch=bachs();
  const result=await payload(await request('/'+uuid(100)+'/review','POST',{decision:'APPROVED',ownershipConfirmed:true},reviewer),503);
  expect(result.error.message).toContain('Connect is not enabled');
  expect(fetch.mock.calls.map(c=>new URL(String(c[0])).pathname)).toEqual(['/v1/accounts/me']);
  expect((await db.query('select status from app_private.payout_account_setups where id=$1',[uuid(100)])).rows[0]).toMatchObject({status:'PENDING_PROVIDER'});
 });
 it('approves the exact connected recipient with one consent checkbox and no mandatory note',async()=>{
  connect=true;const fetch=bachs();
  expect((await payload(await request('/'+uuid(100)+'/review','POST',{decision:'APPROVED',ownershipConfirmed:true},reviewer))).account.status).toBe('APPROVED');
  const applicationRow=(await db.query('select bank_provider,bank_status,bank_recipient_code from public.agent_applications where id=$1',[application])).rows[0];
  expect(applicationRow).toEqual({bank_provider:'BACHS',bank_status:'VERIFIED',bank_recipient_code:destination});
  expect(fetch.mock.calls.every(c=>!new URL(String(c[0])).pathname.startsWith('/v1/transfers'))).toBe(true);
  expect((await payload(await request('/review?status=APPROVED','GET',undefined,reviewer))).accounts[0].payout_eligible).toBe(true);
  await expect(db.query('update app_private.payout_account_setups set account_last4=\'9999\' where id=$1',[uuid(100)])).rejects.toThrow('APPROVED_BANK_DETAILS_IMMUTABLE');
 });
 it('edits a saved account by creating a new sealed revision without modifying the approved snapshot',async()=>{
  bachs('9876543210');
  expect((await payload(await request('/resolve','POST',{...details(101),accountNumber:'9876543210'}),201)).account).toMatchObject({status:'PENDING_PROVIDER',account_last4:'3210'});
  expect((await db.query('select status,account_last4 from app_private.payout_account_setups where id=$1',[uuid(100)])).rows[0]).toEqual({status:'SUPERSEDED',account_last4:'6789'});
  expect((await payload(await request(''))).profiles[0].account.id).toBe(uuid(101));
 });
 it('keeps an unapproved Bachs destination pending and safely resumes provisioning',async()=>{
  bachs('9876543210',false);
  await payload(await request('/'+uuid(101)+'/review','POST',{decision:'APPROVED',ownershipConfirmed:true},reviewer),409);
  expect((await db.query('select status from app_private.payout_account_setups where id=$1',[uuid(101)])).rows[0]).toMatchObject({status:'PENDING_PROVIDER'});
  const fetch=bachs('9876543210');
  await payload(await request('/'+uuid(101)+'/review','POST',{decision:'APPROVED',ownershipConfirmed:true},reviewer));
  expect(fetch.mock.calls.find(c=>new URL(String(c[0])).pathname==='/v1/accounts')?.[1]?.headers).toMatchObject({'Idempotency-Key':'k1-bank:'+uuid(101)+':account'});
 });
 it('blocks bank edits and recipient provisioning while a withdrawal is reserved',async()=>{
  const fetch=bachs();
  await db.query('insert into public.payout_requests(id,university_id,agent_profile_id,requested_by_user_id,amount_kobo) values($1,$2,$3,$4,200000)',[uuid(180),school,profile,owner]);
  await payload(await request('/resolve','POST',details(102)),409);
  expect(fetch).not.toHaveBeenCalled();
 });
 it('honors the bank verification kill switch',async()=>{
  const fetch=bachs();env.PAYMENTS_ENABLED='false';
  try{await payload(await request('/account-name','POST',{agentProfileId:profile,bankCode:'058',accountNumber:'0123456789',authorizedAccount:true}),503);}finally{env.PAYMENTS_ENABLED='true';}
  expect(fetch).not.toHaveBeenCalled();
 });
});

describe('agent-owned bank removal',()=>{
  beforeAll(async()=>{await db.query("update public.payout_requests set status='REJECTED' where id=$1",[uuid(180)]);});
  async function seedAccount(id:number){
    await db.query("update app_private.payout_account_setups set status='SUPERSEDED' where agent_profile_id=$1",[profile]);
    await db.query("insert into app_private.payout_account_setups(id,user_id,agent_profile_id,application_id,institution_id,request_hash,status,bank_code,bank_name,account_name,account_last4,recipient_code,provider_mode) values($1,$2,$3,$4,$5,'removal-fixture','PENDING_REVIEW','058','Test bank','ADA TEST','6789','RCP_remove','live')",[uuid(id),owner,profile,application,school]);
    await db.query("update public.agent_applications set bank_status='VERIFIED',bank_recipient_code='RCP_remove',bank_account_name='ADA TEST',bank_account_last4='6789' where id=$1",[application]);
  }
  it('removes an owned destination, clears the active linkage and cannot resurrect it through an old setup request',async()=>{
    await seedAccount(551);const fetch=provider();
    expect(await payload(await request('/'+uuid(551),'DELETE'))).toEqual({deleted:true});
    expect((await payload(await request(''))).profiles[0].account).toBeNull();
    expect((await db.query("select bank_recipient_code,bank_account_name,bank_account_last4 from public.agent_applications where id=$1",[application])).rows[0]).toEqual({bank_recipient_code:null,bank_account_name:null,bank_account_last4:null});
    expect(await payload(await request('/'+uuid(551),'DELETE'))).toEqual({deleted:true});
    expect((await db.query("select count(*)::int n from app_private.audit_events where action='payout.account_removed' and target_id=$1",[uuid(551)])).rows[0]?.n).toBe(1);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('denies another account and campus without changing the destination',async()=>{
    await seedAccount(552);
    await payload(await request('/'+uuid(552),'DELETE',undefined,foreign),404);
    expect((await db.query('select status from app_private.payout_account_setups where id=$1',[uuid(552)])).rows[0]?.status).toBe('PENDING_REVIEW');
  });
  it('keeps the destination intact while a payout or bank change holds it',async()=>{
    await seedAccount(553);
    await db.query('insert into public.payout_requests(id,university_id,agent_profile_id,requested_by_user_id,amount_kobo) values($1,$2,$3,$4,200000)',[uuid(580),school,profile,owner]);
    try{await payload(await request('/'+uuid(553),'DELETE'),409);expect((await db.query('select status from app_private.payout_account_setups where id=$1',[uuid(553)])).rows[0]?.status).toBe('PENDING_REVIEW');}
    finally{await db.query("update public.payout_requests set status='REJECTED' where id=$1",[uuid(580)]);}
  });
  it('revokes an approved account before erasing its encrypted number while retaining its historical receipt',async()=>{
    await seedAccount(554);
    await db.query("update app_private.payout_account_setups set bank_details_envelope=$2::jsonb where id=$1",[uuid(554),JSON.stringify({sealed:'synthetic-private-number'})]);
    await db.query("update app_private.payout_account_setups set status='APPROVED' where id=$1",[uuid(554)]);
    await payload(await request('/'+uuid(554),'DELETE'));
    expect((await db.query('select status,bank_details_envelope,account_last4 from app_private.payout_account_setups where id=$1',[uuid(554)])).rows[0]).toEqual({status:'SUPERSEDED',bank_details_envelope:null,account_last4:'6789'});
  });
});

describe('two reviewed withdrawal destinations',()=>{
  it('selects only a reviewed account and keeps the current one linked when deleting the other',async()=>{
    env.BACHS_PRICED_CHECKOUT_ENABLED='false';
    env.PAYSTACK_SECRET_KEY='sk_live_test-fixture-only';
    const fetch=provider();
    await db.query("update app_private.payout_account_setups set status='SUPERSEDED' where agent_profile_id=$1",[profile]);
    await db.query("update public.agent_applications set bank_status='VERIFIED',bank_provider='PAYSTACK',bank_recipient_code='RCP_first',bank_account_last4='9988' where id=$1",[application]);
    await db.exec("update app_private.request_rate_limits set window_started_at=now()-interval '2 days',blocked_until=null where scope='PAYOUT_ACCOUNT'");
    await db.query("insert into app_private.payout_account_setups(id,user_id,agent_profile_id,application_id,institution_id,request_hash,status,bank_code,bank_name,account_name,account_last4,recipient_code,provider_mode) values($1,$2,$3,$4,$5,'first-account','APPROVED','058','Test bank','ADA TEST','9988','RCP_first','live')",[uuid(560),owner,profile,application,school]);
    await payload(await request('/resolve','POST',{...details(561),saveMode:'add'}),201);
    const profileAfterAdd=(await payload(await request(''))).profiles[0];
    expect(profileAfterAdd.selected_id).toBe(uuid(560));
    expect(profileAfterAdd.accounts).toHaveLength(2);
    expect(JSON.stringify(profileAfterAdd)).not.toContain('RCP_first');
    await payload(await request('/'+uuid(561)+'/select','POST'),409);
    await payload(await request('/'+uuid(560)+'/select','POST',{},foreign),404);
    const calls=fetch.mock.calls.length;
    await payload(await request('/resolve','POST',{...details(562),accountNumber:'1234567890',saveMode:'add'}),409);
    expect(fetch.mock.calls).toHaveLength(calls);
    await payload(await request('/'+uuid(561)+'/review','POST',{decision:'APPROVED',reason:'Independent ownership evidence confirmed for the verified person.',ownershipConfirmed:true},reviewer));
    expect((await payload(await request(''))).profiles[0].selected_id).toBe(uuid(560));
    await payload(await request('/'+uuid(561)+'/select','POST'));
    expect((await payload(await request(''))).profiles[0].selected_id).toBe(uuid(561));
    await payload(await request('/'+uuid(560),'DELETE'));
    expect((await payload(await request(''))).profiles[0].selected_id).toBe(uuid(561));
  });
});
