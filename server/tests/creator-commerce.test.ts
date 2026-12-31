import { deliveryPinRoutes } from "../src/routes/delivery-pins";
import { readFileSync, readdirSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { test, expect, beforeAll, afterAll, vi } from "vitest";
import { october6Database } from "./helpers/oct6-database";

import { Hono, type Context, type Next } from "hono";
import { testDatabaseAdapter, testSqlClient } from "./helpers/database";
import { creatorRoutes } from "../src/routes/creator";
import { AppError } from "../src/lib/errors";
// Keep the real route validators, SQL, foreign keys, triggers and prior data.
// Only transport, session authentication and external side effects are replaced.
vi.mock("../src/lib/database", () => ({
  database: () => testDatabaseAdapter(db),
  sqlClient: () => testSqlClient(db),
  firstRow: (r: { rows: unknown[] }) => r.rows[0],
}));
vi.mock("../src/middleware/auth", () => ({
  requireAuth: async (_c: Context, next: Next) => next(),
  currentUser: (c: Context) => ({ id: c.req.header("x-user"), universityId: campus, roles: ["STUDENT"] }),
}));

const uuid = () => crypto.randomUUID();
const campus=uuid(), sender=uuid(), second=uuid(), people=[sender,second];
const app = new Hono<{Variables:{requestId:string}}>();
app.use("*",async(c,next)=>{c.set("requestId","local-tests");await next()});
app.route("/creator",creatorRoutes);
app.route("/pins",deliveryPinRoutes);
app.onError((error, c) => c.json({ error: error.message }, error instanceof AppError ? error.status : 500));

async function api(
  user: string,
  path: string,
  body?: unknown,
  status = 200,
  method = body ? "POST" : "GET",
) {
  const response = await app.request(
    path,
    {
      method,
      headers: { "content-type": "application/json", "x-user": user },
      body: JSON.stringify(body),
    },
    { UNIFIED_SCHEMA_READY: "true", LOGISTICS_ENABLED:"true",PHASE_3_SCHEMA_READY:"true" },
    { waitUntil() {}, passThroughOnException() {}, props: {} },
  );
  if(path.startsWith("/pins/") && status===200) expect(response.headers.get("cache-control")).toContain("no-store");
  const data = await response.json();
  expect(response.status, path + " " + JSON.stringify(data)).toBe(status);
  return data;
}

const folder = new URL("../../database/neon/migrations/", import.meta.url);
const baseline = readdirSync(folder)
  .filter((n) => /^2026121[78]\d{6}_.*\.sql$/.test(n))
  .sort();
let db: PGlite;
async function apply(files: string[]) {
  for (const file of files) {
    try {
      await db.exec(readFileSync(new URL(file, folder), "utf8"));
    } catch (e) {
      throw new Error(file + " " + (e as Error).message);
    }
  }
}
beforeAll(async () => {
  db = await october6Database();
  // Restore the same dependencies as the collection cutover rehearsal. The
  // collection cutover requires the later bank/payout migrations to run first.
  await apply([
    "20261007123000_community_feed_and_native_push.sql",
    "20261009100000_bachs_pricing_psychology.sql",
    "20261010120000_versioned_read_cache.sql",
    "20261010130000_default_product_categories.sql",
    "20261013190000_agent_withdrawal_commission.sql",
    "20261013200000_delivery_checkout_recovery.sql",
    "20261013205000_bachs_bank_details.sql",
    "20261013210000_bachs_agent_banks_and_payouts.sql",
    "20261010140000_bachs_collection_cutover.sql",
    "20261014160000_verified_store_payment_recovery.sql",
    "20261014200000_commerce_notifications.sql",
    "20261015110000_exclusive_agent_roles.sql",
    "20261017120000_campus_release.sql",
    "20261017121000_multi_vendor_checkout.sql",
    "20261017163000_release_completed_store_earnings.sql",
    "20261017183000_alumni_public_badges.sql",
    "20261018190000_account_upload_quota_overrides.sql",
  ]);
  await apply(baseline);

  await db.query(
    "insert into public.universities(id,name,slug,updated_at) values($1,'Rehearsal','rehearsal',now())",
    [campus],
  );
  for (const [index, user] of people.entries()) {
    await db.query(
      "insert into public.users(id,email,password_hash,status,updated_at) values($1,$2,'test-only','ACTIVE',now())",
      [user, "person" + index + "@example.invalid"],
    );
    await db.query(
      "insert into public.profiles(id,user_id,university_id,username,display_name,updated_at) values(gen_random_uuid(),$1,$2,$3,$4,now())",
      [user, campus, "user" + index, "Student " + index],
    );
  }

  await apply(["20261222090006_contribution_service_fee.sql","20261231140001_creator_limits.sql",
    "20261231140002_identity_review.sql","20261231140003_creator_prices.sql","20261231140004_creator_withdrawals.sql","20261231140005_delivery_coupons.sql","20261231140006_delivery_pins.sql"]);
},90_000);
afterAll(async()=>{await db?.close()});
const newSeller={role:"VENDOR",displayName:"New kitchen",phone:"+2348012345678",birthDate:"2003-02-17",statement:"Fresh sandwiches and hot drinks on campus.",acceptedTerms:true};
test("creating a workspace never approves identity or rides", async()=>{
  await api(sender,"/creator",{...newSeller,role:"RIDER"},400);
  const a=await api(sender,"/creator",newSeller,201);
  const b=await api(sender,"/creator",newSeller,201);
  expect(b).toEqual(a);
  const status=await api(sender,"/creator/VENDOR");
  expect(status).toMatchObject({state:{verified:false,allowance:5,used:0,application:"DRAFT"}});
  expect(await api(second,"/creator/VENDOR")).toEqual({state:null});
  await api(sender,"/creator",{...newSeller,role:"TUTOR"},201);
});
test("active gifts change verified limits but unverified caps remain", async()=>{
  const read=async()=> (await db.query("select app_private.creator_allowance($1,'product',true) products,app_private.creator_allowance($1,'resource',true) materials,app_private.creator_allowance($1,'resource',false) starter,app_private.creator_allowance($1,'event',true) events,app_private.creator_allowance($1,'contribution',true) contributions",[second])).rows[0];
  expect(await read()).toEqual({products:10,materials:6,starter:5,events:3,contributions:5});
  for(const tier of ["standard","pro"]){
    await db.query("insert into app_private.plan_gifts(user_id,tier,ends_at,reason)values($1,$2,now()+interval '1 day','Local smoke test')",[second,tier]);
    expect(await read()).toEqual(tier==="standard"?{products:25,materials:12,starter:5,events:6,contributions:10}:{products:50,materials:24,starter:5,events:12,contributions:20});
  }
});
test("seller and tutor allowances are separate and re-publishing an item cannot reset a limit",async()=>{
  const start=await api(sender,"/creator",newSeller,201);
  const tutor=await api(sender,"/creator",{...newSeller,role:"TUTOR"},201);
  const category=uuid();
  await db.query("insert into public.product_categories(id,university_id,name,status)values($1,$2,'Canteen test','APPROVED')",[category,campus]);
  const product=() => db.query("insert into public.vendor_products(university_id,vendor_profile_id,name,description,category,price_kobo,image_url,status,category_id)values($1,$2,'Test snack','Snack for this test','Food',50000,'https://example.invalid/p.png','PUBLISHED',$3) returning id",[campus,start.id,category]);
  const material=()=> db.query("insert into public.tutorial_resources(university_id,tutor_profile_id,course_code,title,description,resource_type,publisher_name,status)values($1,$2,'CHM101','Notes','Class notes for this test','NOTE','Tutor','PUBLISHED')",[campus,tutor.id]);
  for(let i=0;i<5;i++){await product();await material();}
  await db.query("update public.vendor_products set status='PAUSED' where vendor_profile_id=$1",[start.id]);
  await db.query("update public.vendor_products set status='PUBLISHED' where vendor_profile_id=$1",[start.id]);
  await expect(product()).rejects.toThrow('CREATOR_VERIFY');
  await expect(material()).rejects.toThrow('CREATOR_VERIFY');
  expect(await api(sender,"/creator/VENDOR")).toMatchObject({state:{used:5,verified:false}});
  await db.query("update public.agent_profiles set verified_at=now() where id=$1",[tutor.id]);
  await material();
  await expect(material()).rejects.toThrow('CREATOR_LIMIT_resource_6');
  await db.query("insert into app_private.official_tutor_profiles(profile_id) values($1)",[tutor.id]);
  await material();
});
test("only active contributions and events use slots, ticketing never consumes a contribution slot",async()=>{
 const collection=()=>db.query("insert into app_private.collections(institution_id,owner,request_id,title,price,fields) values($1,$2,gen_random_uuid(),'Class project',100,'[]') returning id",[campus,sender]);
 const ticket=()=>db.query(`with e as (insert into app_private.campus_events(institution_id,owner,request_id,request_hash,title,description,venue,starts_at,photos,collection_id)
   values($1,$2,gen_random_uuid(),'abc','Campus lectures','Introduction','Theatre',now()+interval '1 hour','[]',gen_random_uuid()) returning *)
   insert into app_private.collections(id,institution_id,owner,request_id,title,price,fields)
   select collection_id,institution_id,owner,gen_random_uuid(),title,100,'[]' from e returning id`,[campus,sender]);
 const initial=await collection();
 for(let i=0;i<4;i++)await collection();
 await expect(collection()).rejects.toThrow("CREATOR_LIMIT_contribution_5");
 const concert=await ticket();await ticket();await ticket();
 await expect(ticket()).rejects.toThrow("CREATOR_LIMIT_event_3");
 await db.query("update app_private.campus_events set ended_at=now() where collection_id=$1",[(concert.rows[0] as {id:string}).id]);
 await db.query("update app_private.collections set closed=true where id=$1",[(initial.rows[0] as {id:string}).id]);
 await ticket();await collection();
});
test("only verified net proceeds can fund an organizer transfer, exactly once and in the correct environment", async()=>{
 const payer=sender, owner=second;
 const {id:profile}=await api(owner,"/creator",newSeller,201);
 const {rows:[appRow]}=await db.query<{application_id:string}>("select application_id from public.agent_profiles where id=$1",[profile]);
 const application=appRow!.application_id;
 const setup=uuid(),policy=uuid(),identity=uuid(),collection=uuid(),request=uuid(),clientId=uuid(),fingerprint='a'.repeat(64);
 const destination="pd_1234567891234",account="acct_1234567891234";
 await db.query("insert into public.media_objects(id,owner_user_id,institution_id,kind,object_key,content_type,size_bytes,original_name) values($1,$2,$3,'kyc',$4,'image/jpeg',100,'student card')",[identity,owner,campus,"test/"+identity]);
 await db.query("insert into public.agent_application_details(application_id,birth_date,is_student,student_document_id,matric_number,department,terms_version,role_details) values($1,'2001-01-01',true,$2,'TEST2026','Engineering','mock',$3::jsonb)",[application,identity,JSON.stringify({intakeVersion:3,clientRequestId:clientId})]);
 await db.query("insert into app_private.agent_identity_submissions(application_id,institution_id,user_id,client_request_id,form_hash,nin_fingerprint,identity_envelope,nin_last4)values($1,$2,$3,$4,$5,$5,$6::jsonb,'1111')",[application,campus,owner,clientId,fingerprint,JSON.stringify({version:"v1",requestId:clientId,universityId:campus,nonce:"a".repeat(16),ciphertext:"b".repeat(36)})]);
 await expect(db.query("update public.agent_applications set status='APPROVED',reviewer_user_id=$2 where id=$1",[application,payer])).rejects.toThrow("CURRENT_IDENTITY_REVIEW_REQUIRED");
 await db.query("insert into app_private.verified_people(user_id,identity_fingerprint,verified_by)values($1,$2,$3)",[owner,fingerprint,payer]);
 await db.query("update public.agent_applications set status='APPROVED',reviewer_user_id=$2,kyc_status='MANUALLY_VERIFIED',phone_verified_at=now(),bank_status='VERIFIED',bank_recipient_code=$3 where id=$1",[application,payer,destination]);
 await db.query("update public.agent_profiles set verified_at=now() where id=$1",[profile]);
 await db.query(`insert into app_private.payout_account_setups(id,user_id,agent_profile_id,application_id,institution_id,request_hash,status,bank_code,bank_name,account_name,account_last4,recipient_code,provider_mode,provider,connected_account_id,bank_details_envelope)
   values($1,$2,$3,$4,$5,$6,'APPROVED','123','Test bank','Test owner','1234',$7,'test','BACHS',$8,$9::jsonb)`,[setup,owner,profile,application,campus,fingerprint,destination,account,JSON.stringify({version:1,nonce:"mock",ciphertext:"mock"})]);
 await db.query(`insert into app_private.payout_cost_policies(id,university_id,agent_type,version,fee_bearer,low_fee_kobo,middle_fee_kobo,high_fee_kobo,duty_threshold_kobo,duty_kobo,source_url,approval_note,approved_by,provider,commission_tiers)
   values($1,$2,'VENDOR','test','PLATFORM',5000,5000,5000,1000000,5000,'https://example.invalid','Synthetic test policy',$3,'BACHS','[{"upToKobo":null,"basisPoints":500}]'::jsonb)`,[policy,campus,payer]);
 await db.query("insert into app_private.active_payout_cost_policies(university_id,agent_type,policy_id)values($1,'VENDOR',$2)",[campus,policy]);
 await db.query("insert into app_private.collections(id,institution_id,owner,request_id,title,price,fields)values($1,$2,$3,gen_random_uuid(),'Thursday practice',100,'[]')",[collection,campus,owner]);
 await db.query("insert into app_private.contribution_orders(reference,collection_id,payer,amount,service_fee_kobo,provider_mode,answers)values('mock',$1,$2,10500,500,'test','[]')",[collection,payer]);
 const available=async (u=owner,mode='test')=>(await db.query<{n:number}>("select app_private.collection_available($1,$2,$3,$4)::int n",[collection,u,campus,mode])).rows[0]!.n;
 expect(await available()).toBe(0);
 await db.query("insert into app_private.contribution_receipts(reference,payment_id,collection_id,receipt_no,provider_paid_at,fee_kobo,beneficiary,debit_clearing_kobo,credit_payable_kobo,credit_service_fee_kobo)values('mock','pay_test', $1,1,now(),100,$2,10500,10000,500)",[collection,owner]);
 expect(await available()).toBe(10000);expect(await available(payer)).toBeNull();expect(await available(owner,'live')).toBe(0);
 const quote=uuid();
 const addQuote=(amount:number)=>db.query(`insert into app_private.agent_payout_quotes(id,user_id,university_id,agent_profile_id,agent_type,policy_id,account_setup_id,recipient_code,provider_mode,amount_kobo,estimated_fee_kobo,fee_allowance_kobo,bank_net_kobo,expected_transfer_fee_kobo,expected_statutory_duty_kobo,transfer_fee_allowance_kobo,statutory_duty_allowance_kobo,minimum_withdrawal_kobo,statutory_duty_policy,payout_commission_kobo,provider,connected_account_id,collection_id)values($1,$2,$3,$4,'VENDOR',$5,$6,$7,'test',$8,5000,0,$8,5000,0,0,0,1,'PLATFORM_ABSORBS_PENDING_STATEMENT',0,'BACHS',$9,$10)`,[quote,owner,campus,profile,policy,setup,destination,amount,account,collection]);
 await expect(addQuote(10500)).rejects.toThrow("PAYOUT_BALANCE_INSUFFICIENT");
 await addQuote(10000);
 const submit=async()=>(await db.query<{id:string}>("select app_private.create_ledger_payout($1,$2,$3,$4) id",[quote,owner,campus,request])).rows[0]!.id;
 const id=await submit();expect(await submit()).toBe(id);expect(await available()).toBe(0);
 const approve=async(limit:number)=>(await db.query<{ok:boolean}>("select app_private.approve_express_payout($1,$2,$3,'test',$4,'mock') ok",[id,owner,campus,limit])).rows[0]!.ok;
 expect(await approve(9999)).toBe(false); expect(await approve(10000)).toBe(true);expect(await approve(10000)).toBe(false);
 expect((await db.query("select status from public.payout_requests where id=$1",[id])).rows[0]).toEqual({status:"APPROVED"});
});
test("a free delivery code reserves exactly the fare and keeps the campaign budget", async()=>{
 const create=(scope:string)=>db.query("insert into app_private.discount_codes(institution_id,scope,percent,code,ends_at,max_uses,budget_kobo,created_by)values($1,$2,100,'RIDE100',now()+interval '1 day',2,80000,$3)",[campus,scope,sender]);
 await expect(create("STORE")).rejects.toThrow("discount_codes_percent_check");
 await create("RIDER");
 const redeem=(buyer:string)=>db.query("select app_private.reserve_commerce_discount(gen_random_uuid(),$1,$2,'RIDER','RIDE100',80000,now()+interval '15 minutes')::int as credit",[buyer,campus]);
 expect((await redeem(second)).rows[0]).toEqual({credit:80000});
 await expect(redeem(sender)).rejects.toThrow("DISCOUNT_BUDGET_EXHAUSTED");
});

test("one delivery pin is buyer-controlled, rider-scoped and expires on reassignment or delivery",async()=>{
 const job=uuid(),order=uuid(),rider=uuid(),riderProfile=uuid(),application=uuid(),zone=uuid(),stranger=uuid();
 await db.query("insert into public.users(id,email,password_hash,status,updated_at) values($1,'rider@example.invalid','test-only','ACTIVE',now())",[rider]);
 await db.query("insert into public.profiles(id,user_id,university_id,username,display_name,updated_at) values(gen_random_uuid(),$1,$2,'rider','Rider One',now())",[rider,campus]);
 await db.query("insert into public.agent_applications(id,user_id,university_id,agent_type,display_name,phone_e164,statement,status)values($1,$2,$3,'RIDER','Rider One','+2348000000000','Synthetic approved fixture only','APPROVED')",[application,rider,campus]);
 await db.query("insert into public.agent_profiles(id,user_id,university_id,application_id,agent_type,display_name,verified_at,status)values($1,$2,$3,$4,'RIDER','Rider One',now(),'ACTIVE')",[riderProfile,rider,campus,application]);
 await db.query("insert into public.delivery_zones(id,university_id,name,base_fee_kobo)values($1,$2,'Test campus',10000)",[zone,campus]);
 const {id:vendor}=await api(sender,"/creator",newSeller,201);
 await db.query("insert into public.orders(id,university_id,buyer_user_id,vendor_profile_id,status,subtotal_kobo,delivery_zone_id,fulfilment_mode)values($1,$2,$3,$4,'READY',30000,$5,'RIDER')",[order,campus,second,vendor,zone]);
 await db.query("insert into public.order_delivery_snapshots(order_id,university_id,recipient_name,recipient_phone_e164,delivery_location)values($1,$2,'Test customer','+2348000000000','Main gate')",[order,campus]);
 await db.query("insert into public.delivery_jobs(id,order_id,university_id,rider_profile_id,zone_id,status,pickup_code_hash,delivery_code_hash,reserved_at,reservation_expires_at)values($1,$2,$3,$4,$5,'RESERVED','mock','mock',now(),now()+interval '10 minutes')",[job,order,campus,riderProfile,zone]);
 const buyerPath="/pins/orders/"+order,riderPath="/pins/jobs/"+job;
 expect(await api(stranger,buyerPath)).toEqual({assignment:null});
 const {assignment}=await api(second,buyerPath);
 expect(assignment).toMatchObject({riderName:"Rider One",jobId:job,remainingMs:0});
 const point=()=>({consent:true,jobId:job,reservation:assignment.reservation,latitude:6.01,longitude:5.02,accuracyMetres:10,capturedAt:new Date().toISOString()});
 expect(await api(rider,riderPath)).toEqual({address:"Main gate",pin:null});
 await api(second,buyerPath,{...point(),consent:false},400,"PUT");
 await api(second,buyerPath,{...point(),capturedAt:new Date(Date.now()-120000).toISOString()},422,"PUT");
 await api(stranger,buyerPath,point(),409,"PUT");
 expect((await api(second,buyerPath,point(),200,"PUT")).remainingMs).toBeGreaterThan(0);
 await api(second,riderPath,undefined,404);
 await api(sender,riderPath,undefined,404);
 await api(stranger,buyerPath,undefined,200,"DELETE");
 const {pin}=await api(rider,riderPath);
 expect(pin).toMatchObject({latitude:6.01,longitude:5.02,accuracyMetres:10});
 expect(pin.remainingMs).toBeLessThanOrEqual(600000);
 const pending=point();
 const revoked=await api(second,buyerPath,undefined,200,"DELETE");
 expect((await api(rider,riderPath)).pin).toBeNull();
 await api(second,buyerPath,pending,409,"PUT");
 assignment.reservation=revoked.reservation;
 await api(second,buyerPath,point(),200,"PUT");
 await db.query("update app_private.delivery_pins set expires_at=now()-interval '1 second' where job_id=$1",[job]);
 expect((await api(rider,riderPath)).pin).toBeNull();
 await db.query("update public.delivery_jobs set reserved_at=now() where id=$1",[job]);
 await api(second,buyerPath,point(),409,"PUT");
 assignment.reservation=(await api(second,buyerPath)).assignment.reservation;
 await api(second,buyerPath,point(),200,"PUT");
 await db.query("update public.delivery_jobs set status='PICKED_UP',picked_up_at=now() where id=$1",[job]);
 await db.query("update public.orders set status='IN_DELIVERY' where id=$1",[order]);
 expect((await api(rider,riderPath)).pin).toBeTruthy();
 await db.query("update public.delivery_jobs set status='DELIVERED',delivered_at=now() where id=$1",[job]);
 await api(rider,riderPath,undefined,404);
 expect((await db.query("select 1 from app_private.delivery_pins where job_id=$1",[job])).rows).toHaveLength(0);
});
