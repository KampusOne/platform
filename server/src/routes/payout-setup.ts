import {bachsAgentProvider,provisionBachsBank,bachsPlatform} from "../lib/bachs-connect";
import {encryptBankDetails,decryptBankDetails,type BankEnvelope} from "../lib/bank-envelope";
import { Hono } from "hono";
import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import type { Bindings, Variables } from "../types";
import { currentUser, requireAuth } from "../middleware/auth";
import { database, firstRow, sqlClient } from "../lib/database";
import { AppError } from "../lib/errors";
import { input } from "../lib/input";
import { requireAgentIdentity, requireFullKyc } from "../lib/kyc";
import { resolveAdminScope } from "../lib/admin-access";
import {
  accountRequestHash,
  compareBankName,
  listNigerianBanks,
  requirePayoutProvider,
  resolvePayoutAccount,
  resolveBankAccountName,
} from "../lib/payout-provider";

export const payoutSetupRoutes = new Hono<{
  Bindings: Bindings;
  Variables: Variables;
}>();
payoutSetupRoutes.use("*", requireAuth);
payoutSetupRoutes.use("*", async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  const ready=firstRow(await database(c.env).execute<{ready:boolean}>(sql`select to_regprocedure('app_private.payout_setup_has_pending(uuid)') is not null as ready`));
  if(!ready?.ready)throw new AppError(503,'FEATURE_DISABLED','Bank editing is awaiting the database update. Your saved account has not changed.');
  await next();
});
const accountFields = sql`id,agent_profile_id,provider,status,bank_code,bank_name,account_name,account_last4,name_match,review_note,provider_mode,created_at`;
async function accountById(env: Bindings, id: string) {
  return firstRow(
    await database(env).execute(
      sql`select ${accountFields} from app_private.payout_account_setups where id=${id}::uuid`,
    ),
  );
}

payoutSetupRoutes.get("/", async (c) => {
  const user = currentUser(c),
    db = database(c.env);
  const profiles = await db.execute<{
    id: string;
    agent_type: string;
    display_name: string;
    university_id: string;
    bank_status: string;
    selected_id: string | null;
  }>(
    sql`select p.id,p.agent_type,p.display_name,p.university_id,a.bank_status,
      (select s.id from app_private.payout_account_setups s where s.application_id=a.id and s.agent_profile_id=p.id and s.user_id=p.user_id
       and s.institution_id=p.university_id and s.status='APPROVED' and a.bank_status='VERIFIED' and s.recipient_code=a.bank_recipient_code
       and s.provider=a.bank_provider order by s.created_at desc limit 1) as selected_id
       from public.agent_profiles p join public.agent_applications a on a.id=p.application_id where p.user_id=${user.id}::uuid and p.university_id=${user.universityId}::uuid and p.status='ACTIVE' and a.status='APPROVED' order by p.created_at`,
  );
  const records = await db.execute<
    Record<string, unknown> & { agent_profile_id: string }
  >(
    sql`select ${accountFields} from app_private.payout_account_setups where user_id=${user.id}::uuid and institution_id=${user.universityId}::uuid and status not in('SUPERSEDED','FAILED') order by agent_profile_id,created_at desc`,
  );
  return c.json({
    profiles: profiles.rows.map((profile) => ({
      ...profile,
      accounts: records.rows.filter(account => account.agent_profile_id === profile.id),
      account: records.rows.find(account => account.agent_profile_id===profile.id && account.id===profile.selected_id) ??
        records.rows.find(
          (account) => account.agent_profile_id === profile.id,
        ) ?? null,
    })),
    providerAvailable:
      c.env.PAYMENTS_ENABLED === "true" &&
      Boolean((bachsAgentProvider(c.env)?c.env.BACHS_API_KEY&&c.env.KYC_ENCRYPTION_KEY:c.env.PAYSTACK_SECRET_KEY)&&c.env.KYC_FINGERPRINT_SECRET),
  });
});
payoutSetupRoutes.delete('/:id', async c => {
  const user = currentUser(c), id = z.string().uuid().safeParse(c.req.param('id'));
  if (!id.success) throw new AppError(400, 'BAD_REQUEST', 'Choose a saved bank account.');
  const db = database(c.env);
  const account = firstRow(await db.execute<{ agent_profile_id: string; application_id: string; status: string }>(sql`
    select s.agent_profile_id,s.application_id,s.status from app_private.payout_account_setups s
    join public.agent_profiles p on p.id=s.agent_profile_id
    where s.id=${id.data}::uuid and s.user_id=${user.id}::uuid and s.institution_id=${user.universityId}::uuid
      and p.user_id=${user.id}::uuid and p.university_id=${user.universityId}::uuid`));
  if (!account) throw new AppError(404, 'NOT_FOUND', 'This bank account was not found.');
  if (account.status === 'SUPERSEDED') return c.json({ deleted: true });
  const client = sqlClient(c.env);
  const results = await client.transaction([
    client`select id from public.agent_profiles where id=${account.agent_profile_id}::uuid for update`,
    client`with removed as (
      update app_private.payout_account_setups s set status='SUPERSEDED',updated_at=now()
      where s.id=${id.data}::uuid and s.user_id=${user.id}::uuid and s.institution_id=${user.universityId}::uuid
        and s.status in ('PENDING_PROVIDER','PENDING_REVIEW','APPROVED','REJECTED')
        and not app_private.payout_setup_has_pending(s.agent_profile_id)
        and not exists(select 1 from app_private.payout_account_setups r where r.agent_profile_id=s.agent_profile_id and r.status='RESOLVING')
        and exists(select 1 from public.agent_profiles p where p.id=s.agent_profile_id and p.user_id=${user.id}::uuid and p.university_id=${user.universityId}::uuid and p.status='ACTIVE')
      returning s.id,s.application_id,s.institution_id,s.recipient_code
    ), unlinked as (
      update public.agent_applications a set bank_status='PENDING',bank_provider=null,bank_recipient_code=null,bank_account_name=null,bank_account_last4=null,updated_at=now()
      from removed where a.id=removed.application_id and (a.bank_recipient_code is null or a.bank_recipient_code=removed.recipient_code) returning a.id
    ), audited as (
      insert into app_private.audit_events(actor_user_id,university_id,action,target_type,target_id,request_id,outcome,metadata)
      select ${user.id}::uuid,removed.institution_id,'payout.account_removed','payout_account',removed.id::text,${c.get('requestId') ?? null},'succeeded','{}'::jsonb from removed returning id
    ) select id from removed where exists(select 1 from audited)`,
    // Clear the secret after revocation in a separate statement: approved-bank
    // immutability protects financial history until the status is revoked.
    client`update app_private.payout_account_setups set bank_details_envelope=null where id=${id.data}::uuid and user_id=${user.id}::uuid and institution_id=${user.universityId}::uuid and status='SUPERSEDED'`,
  ]);
  if (!results[1]?.length) throw new AppError(409, 'CONFLICT', 'This bank account changed or has a payout in progress. Refresh your bank details before removing it.');
  // Historical masked receipts remain valid; this destination cannot be used
  // for another withdrawal and its encrypted account number is erased.
  return c.json({ deleted: true });
});
// Selecting a reviewed destination never approves it. The existing payout
// procedure checks the linked recipient again under the same agent lock.
payoutSetupRoutes.post("/:id/select", async c => {
  const user=currentUser(c), id=z.string().uuid().safeParse(c.req.param("id"));
  if(!id.success) throw new AppError(400,"BAD_REQUEST","Choose a saved bank account.");
  const mode=requirePayoutProvider(c.env), provider=bachsAgentProvider(c.env)?"BACHS":"PAYSTACK";
  const owner=firstRow(await database(c.env).execute<{agent_profile_id:string;application_id:string}>(sql`
    select s.agent_profile_id,s.application_id from app_private.payout_account_setups s
    join public.agent_profiles p on p.id=s.agent_profile_id and p.application_id=s.application_id
    where s.id=${id.data}::uuid and s.user_id=${user.id}::uuid and s.institution_id=${user.universityId}::uuid
    and p.user_id=s.user_id and p.university_id=s.institution_id and p.status='ACTIVE'`));
  if(!owner) throw new AppError(404,"NOT_FOUND","Saved account not found.");
  await requireAgentIdentity(c.env, owner.application_id);
  const client=sqlClient(c.env);
  const results=await client.transaction([
    client`select id from public.agent_profiles where id=${owner.agent_profile_id}::uuid for update`,
    client`with selected as (
      update public.agent_applications a set bank_status='VERIFIED',bank_provider=s.provider,
       bank_recipient_code=s.recipient_code,bank_account_name=s.account_name,bank_account_last4=s.account_last4,updated_at=now()
      from app_private.payout_account_setups s join public.agent_profiles p on p.id=s.agent_profile_id
      where a.id=s.application_id and p.application_id=a.id and a.status='APPROVED' and p.status='ACTIVE'
       and s.id=${id.data}::uuid and s.agent_profile_id=${owner.agent_profile_id}::uuid and s.user_id=${user.id}::uuid
       and s.institution_id=${user.universityId}::uuid and s.user_id=p.user_id and s.institution_id=p.university_id
       and s.status='APPROVED' and s.provider_mode=${mode} and s.provider_mode='live' and s.provider=${provider}
       and s.recipient_code is not null and not app_private.payout_setup_has_pending(p.id)
       and not exists(select 1 from app_private.payout_account_setups r where r.agent_profile_id=p.id and r.status='RESOLVING')
      returning s.id,s.institution_id
    ) insert into app_private.audit_events(actor_user_id,university_id,action,target_type,target_id,request_id,outcome,metadata)
    select ${user.id}::uuid,institution_id,'payout.account_selected','payout_account',id::text,${c.get("requestId")??null},'succeeded','{}'::jsonb from selected returning id`
  ]);
  if(!results[1]?.length) throw new AppError(409,"CONFLICT","Choose an approved bank after any pending withdrawal finishes.");
  return c.json({selectedId:id.data});
});
payoutSetupRoutes.get("/banks", async (c) => {
  const user = currentUser(c);
  if (
    !firstRow(
      await database(c.env).execute(
        sql`select p.id from public.agent_profiles p join public.agent_applications a on a.id=p.application_id where p.user_id=${user.id}::uuid and p.university_id=${user.universityId}::uuid and p.status='ACTIVE' and a.status='APPROVED' limit 1`,
      ),
    )
  )
    throw new AppError(
      403,
      "FORBIDDEN",
      "An approved agent profile is required.",
    );
  const rate = firstRow(
    await database(c.env).execute<{ allowed: boolean }>(
      sql`select app_private.consume_request_rate_limit('PAYOUT_BANK_LIST',${user.id},20,3600,3600) allowed`,
    ),
  );
  if (!rate?.allowed)
    throw new AppError(
      429,
      "RATE_LIMITED",
      "The bank list has been requested too often. Please try again later.",
    );
  return c.json({ banks: await listNigerianBanks(c.env) });
});
payoutSetupRoutes.post("/account-name",async c=>{
  const user=currentUser(c),d=await input(c,z.object({agentProfileId:z.string().uuid(),bankCode:z.string().regex(/^[0-9]{3,20}$/),accountNumber:z.string().regex(/^[0-9]{10}$/),authorizedAccount:z.literal(true)}).strict());
  const profile=firstRow(await database(c.env).execute<{application_id:string}>(sql`select p.application_id from public.agent_profiles p join public.agent_applications a on a.id=p.application_id where p.id=${d.agentProfileId}::uuid and p.user_id=${user.id}::uuid and p.university_id=${user.universityId}::uuid and p.status='ACTIVE' and a.status='APPROVED'`));
  if(!profile)throw new AppError(403,"FORBIDDEN","Choose your approved agent profile.");
  await requireAgentIdentity(c.env,profile.application_id);
  const allowed=firstRow(await database(c.env).execute<{allowed:boolean}>(sql`select app_private.consume_request_rate_limit('PAYOUT_NAME_LOOKUP',${user.id},15,86400,86400) as allowed`));
  if(!allowed?.allowed)throw new AppError(429,"RATE_LIMITED","Please wait before checking another bank account.");
  return c.json({accountName:await resolveBankAccountName(c.env,d.bankCode,d.accountNumber)});
});
payoutSetupRoutes.post("/resolve", async (c) => {
  const user = currentUser(c),
    db = database(c.env),
    providerMode = requirePayoutProvider(c.env);
  const d = await input(
    c,
    z.object({
      agentProfileId: z.string().uuid(),
      bankCode: z.string().regex(/^[0-9]{3,20}$/),
      accountNumber: z.string().regex(/^[0-9]{10}$/),
      requestId: z.string().uuid(),
      saveMode: z.enum(["add","replace"]).optional(),
      replaceId: z.string().uuid().optional(),
      authorizedAccount: z.literal(true),
    }),
  );
  const hash = await accountRequestHash(
    c.env,
    JSON.stringify([user.id, d.agentProfileId, d.bankCode, d.accountNumber]),
  );
  await db.execute(
    sql`update app_private.payout_account_setups set status='FAILED',updated_at=now() where user_id=${user.id}::uuid and agent_profile_id=${d.agentProfileId}::uuid and status='RESOLVING' and updated_at<now()-interval '2 minutes'`,
  );
  const previous = firstRow(
    await db.execute<{ user_id: string; institution_id:string;request_hash: string; status: string }>(
      sql`select user_id,institution_id,request_hash,status from app_private.payout_account_setups where id=${d.requestId}::uuid`,
    ),
  );
  if (previous) {
    if (previous.user_id !== user.id || previous.institution_id!==user.universityId||previous.request_hash !== hash)
      throw new AppError(
        409,
        "CONFLICT",
        "That request identifier was already used. Start a new account setup.",
      );
    if (previous.status === "RESOLVING")
      throw new AppError(
        409,
        "CONFLICT",
        "This account verification is already in progress.",
      );
    if (previous.status === "FAILED" || previous.status === 'SUPERSEDED')
      throw new AppError(
        409,
        "CONFLICT",
        "That verification did not complete. Start a new attempt.",
        { restartRequired: true },
      );
    return c.json({ account: await accountById(c.env, d.requestId) });
  }
  const profile = firstRow(
    await db.execute<{
      application_id: string;
      university_id: string;
      legal_name: string;
    }>(
      sql`select p.application_id,p.university_id,a.legal_name from public.agent_profiles p join public.agent_applications a on a.id=p.application_id where p.id=${d.agentProfileId}::uuid and p.user_id=${user.id}::uuid and p.university_id=${user.universityId}::uuid and p.status='ACTIVE' and a.status='APPROVED'`,
    ),
  );
  if (!profile)
    throw new AppError(403, "FORBIDDEN", "Choose your approved agent profile.");
  await requireAgentIdentity(c.env, profile.application_id);
  if (
    firstRow(
      await db.execute(
        sql`select true as pending where app_private.payout_setup_has_pending(${d.agentProfileId}::uuid)`,
      ),
    )
  )
    throw new AppError(
      409,
      "CONFLICT",
      "Wait for your pending payout to be resolved before changing its destination.",
    );
  // Legacy clients have one change button. Refuse ambiguous replacement if two are saved.
  const saved = (await db.execute<{id:string;request_hash:string}>(sql`
    select id,request_hash from app_private.payout_account_setups where agent_profile_id=${d.agentProfileId}::uuid
    and user_id=${user.id}::uuid and institution_id=${user.universityId}::uuid
    and status not in('SUPERSEDED','FAILED','RESOLVING') order by created_at desc`)).rows;
  const replaceId=d.saveMode==="add" ? null : d.saveMode==="replace" ? d.replaceId ?? null : saved.length===1 ? saved[0]!.id : null;
  if((d.saveMode==="replace" && !replaceId) || (replaceId && !saved.some(row=>row.id===replaceId))
      || (!replaceId && saved.length>=2) || saved.some(row=>row.id!==replaceId && row.request_hash===hash))
    throw new AppError(409,"CONFLICT","Review your saved accounts. Choose a different bank or replace one of the two saved accounts.");
  const rate = firstRow(
    await db.execute<{ allowed: boolean }>(
      sql`select app_private.consume_request_rate_limit('PAYOUT_ACCOUNT',${user.id},5,86400,86400) allowed`,
    ),
  );
  if (!rate?.allowed)
    throw new AppError(
      429,
      "RATE_LIMITED",
      "Your account verification limit has been reached. Try again tomorrow.",
    );
  const reserved = firstRow(
    await db.execute(
      sql`insert into app_private.payout_account_setups(id,user_id,agent_profile_id,application_id,institution_id,request_hash,status,bank_code,provider_mode,provider) values(${d.requestId}::uuid,${user.id}::uuid,${d.agentProfileId}::uuid,${profile.application_id}::uuid,${profile.university_id}::uuid,${hash},'RESOLVING',${d.bankCode},${providerMode},${bachsAgentProvider(c.env)?'BACHS':'PAYSTACK'}) on conflict do nothing returning id`,
    ),
  );
  if (!reserved)
    throw new AppError(
      409,
      "CONFLICT",
      "An account verification is already in progress.",
    );
  try {
    const resolved = await resolvePayoutAccount(
      c.env,
      d.bankCode,
      d.accountNumber,
    );
    const match = compareBankName(profile.legal_name ?? "", resolved.name);
    const bachs=bachsAgentProvider(c.env),status=bachs?'PENDING_PROVIDER':'PENDING_REVIEW';
    const envelope=bachs?await encryptBankDetails(c.env,{bankCode:d.bankCode,accountNumber:d.accountNumber,accountName:resolved.name,contactEmail:user.email},user.id,profile.university_id,d.requestId):null;
    const client = sqlClient(c.env);
    // Transaction takes the same profile lock as payout requests, then ensures no
    // payout was reserved while the external bank request was in flight.
    await client.transaction([
      client`select id from public.agent_profiles where id=${d.agentProfileId}::uuid for update`,
      client`update app_private.payout_account_setups set status=${status},bank_details_envelope=${envelope?JSON.stringify(envelope):null}::jsonb,bank_name=${resolved.bankName},account_name=${resolved.name},account_last4=${resolved.last4},recipient_code=${resolved.recipientCode},name_match=${match},updated_at=now() where id=${d.requestId}::uuid and status='RESOLVING'
      and (select count(*) from app_private.payout_account_setups r where r.agent_profile_id=${d.agentProfileId}::uuid
        and r.status not in('SUPERSEDED','FAILED','RESOLVING') and r.id is distinct from ${replaceId}::uuid and r.request_hash<>${hash})<2
      and not exists(select 1 from app_private.payout_account_setups r where r.agent_profile_id=${d.agentProfileId}::uuid
        and r.status not in('SUPERSEDED','FAILED','RESOLVING') and r.id is distinct from ${replaceId}::uuid and r.request_hash=${hash})
      and (${replaceId}::uuid is null or exists(select 1 from app_private.payout_account_setups r where r.agent_profile_id=${d.agentProfileId}::uuid and r.id=${replaceId}::uuid and r.status not in('SUPERSEDED','FAILED','RESOLVING')))
      and exists(select 1 from public.agent_profiles p join public.agent_applications a on a.id=p.application_id where p.id=${d.agentProfileId}::uuid and p.status='ACTIVE' and a.status='APPROVED') and not app_private.payout_setup_has_pending(${d.agentProfileId}::uuid)`,
      client`update app_private.payout_account_setups set status='SUPERSEDED',updated_at=now() where agent_profile_id=${d.agentProfileId}::uuid and id=${replaceId}::uuid and status not in('RESOLVING','FAILED','SUPERSEDED') and exists(select 1 from app_private.payout_account_setups where id=${d.requestId}::uuid and status=${status}) and not app_private.payout_setup_has_pending(${d.agentProfileId}::uuid)`,
      client`update public.agent_applications set bank_status='PENDING',bank_provider=${bachs?'BACHS':'PAYSTACK'},bank_recipient_code=null,bank_account_name=${resolved.name},bank_account_last4=${resolved.last4},updated_at=now() where id=${profile.application_id}::uuid
       and (bank_recipient_code is null or bank_recipient_code=(select recipient_code from app_private.payout_account_setups where id=${replaceId}::uuid))
       and exists(select 1 from app_private.payout_account_setups where id=${d.requestId}::uuid and status=${status})`,
      client`update app_private.payout_account_setups set bank_details_envelope=null where id=${replaceId}::uuid and user_id=${user.id}::uuid and institution_id=${user.universityId}::uuid and status='SUPERSEDED'`,
      client`insert into app_private.audit_events(actor_user_id,university_id,action,target_type,target_id,request_id,outcome,metadata) select ${user.id}::uuid,${profile.university_id}::uuid,'payout.account_resolved','payout_account',${d.requestId},${c.get("requestId") ?? null},'succeeded',${JSON.stringify({ nameMatch: match, providerMode })}::jsonb where exists(select 1 from app_private.payout_account_setups where id=${d.requestId}::uuid and status=${status})`,
    ]);
    const account = await accountById(c.env, d.requestId);
    if (account?.status !== status)
      throw new AppError(
        409,
        "CONFLICT",
        "Your agent or payout status changed. Review it before trying again.",
      );
    return c.json({ account }, 201);
  } catch (caught) {
    await db.execute(
      sql`update app_private.payout_account_setups set status='FAILED',updated_at=now() where id=${d.requestId}::uuid and status='RESOLVING'`,
    );
    if (caught instanceof AppError) {
      throw new AppError(caught.status, caught.code, caught.message, {
        ...caught.details,
        restartRequired: true,
      });
    }
    throw caught;
  }
});

payoutSetupRoutes.get("/review", async (c) => {
  const user = currentUser(c),
    scope = await resolveAdminScope(
      c.env,
      user,
      c.req.query("universityId"),
      "finance.review",
    );
  const status = c.req.query("status") ?? "PENDING_REVIEW";
  if (!["PENDING_REVIEW", "PENDING_PROVIDER", "APPROVED", "REJECTED"].includes(status))
    throw new AppError(
      400,
      "BAD_REQUEST",
      "Choose a valid payout setup status.",
    );
  const offset = Math.max(
    0,
    Math.min(100000, Number(c.req.query("offset") ?? 0) || 0),
  );
  const rows = await database(c.env).execute<
    Record<string, unknown> & {
      application_id: string;
      provider_mode: string;
      provider: string;
      status: string;
    }
  >(
    sql`select s.id,s.agent_profile_id,s.application_id,s.provider,s.status,s.bank_code,s.bank_name,s.account_name,s.account_last4,s.name_match,s.review_note,s.provider_mode,s.created_at,p.display_name,p.agent_type,p.status profile_status,a.status application_status,u.status::text owner_status,s.institution_id university_id,a.legal_name from app_private.payout_account_setups s join public.agent_profiles p on p.id=s.agent_profile_id join public.agent_applications a on a.id=s.application_id join public.users u on u.id=s.user_id where (s.status=${status} or(${status}='PENDING_REVIEW' and s.status='PENDING_PROVIDER')) and (${scope}::uuid is null or s.institution_id=${scope}::uuid) order by s.created_at desc limit 50 offset ${offset}`,
  );
  const bachsReady=rows.rows.some(row=>row.provider==='BACHS'&&row.status==='APPROVED')?await bachsPlatform(c.env).then(p=>p.connect).catch(()=>false):false;
  const accounts = await Promise.all(
    rows.rows.map(async (row) => {
      let eligible = false;
      if (
        row.status === "APPROVED" &&
        row.provider_mode === "live" &&
        row.profile_status === "ACTIVE" &&
        row.application_status === "APPROVED" &&
        row.owner_status === "ACTIVE" &&
        c.env.PAYMENTS_ENABLED === "true" &&
        (row.provider==='BACHS'?bachsReady&&c.env.BACHS_API_KEY?.startsWith('sk_live_'):c.env.PAYSTACK_SECRET_KEY?.startsWith("sk_live_"))
      ) {
        try {
          await requireFullKyc(c.env, row.application_id);
          eligible = true;
        } catch {
          eligible = false;
        }
      }
      const { application_id, ...safe } = row;
      return { ...safe, payout_eligible: eligible };
    }),
  );
  return c.json({ accounts, offset, limit: 50 });
});
payoutSetupRoutes.post("/:id/review", async (c) => {
  const user = currentUser(c),
    id = z.string().uuid().safeParse(c.req.param("id"));
  if (!id.success)
    throw new AppError(400, "BAD_REQUEST", "Choose a valid payout setup.");
  const d = await input(
    c,
    z.object({
      decision: z.enum(["APPROVED", "REJECTED"]),
      reason: z.string().trim().max(1500).optional(),
      confirmed: z.boolean().optional(),
      ownershipConfirmed: z.boolean().optional(),
    }),
  );
  if(d.decision==='REJECTED'&&!d.confirmed&&(!d.reason||d.reason.length<12))throw new AppError(400,'BAD_REQUEST','Confirm this account decision before saving it.');
  const reason=d.reason?.trim()||(d.decision==='APPROVED'?'Ownership evidence reviewed; bank account approval consent confirmed.':'Account correction decision reviewed and consent confirmed.');
  const db = database(c.env);
  const account = firstRow(
    await db.execute<{
      user_id: string;
      application_id: string;
      institution_id: string;
      agent_profile_id: string;
      provider_mode: string;
      provider:string;
      status:string;
      bank_details_envelope:BankEnvelope|null;
    }>(
      sql`select user_id,application_id,institution_id,agent_profile_id,provider_mode,provider,status,bank_details_envelope from app_private.payout_account_setups where id=${id.data}::uuid`,
    ),
  );
  if (!account)
    throw new AppError(404, "NOT_FOUND", "That payout setup was not found.");
  await resolveAdminScope(
    c.env,
    user,
    account.institution_id,
    "finance.review",
  );
  if (account.user_id === user.id)
    throw new AppError(
      403,
      "FORBIDDEN",
      "Another authorized reviewer must review your payout details.",
    );
  if (d.decision === "APPROVED") {
    if (!d.ownershipConfirmed)
      throw new AppError(
        400,
        "BAD_REQUEST",
        "Confirm independent ownership evidence before approving this bank account.",
      );
    await requireAgentIdentity(c.env, account.application_id);
    if(!['PENDING_PROVIDER','PENDING_REVIEW'].includes(account.status)||firstRow(await db.execute(sql`select true as pending where app_private.payout_setup_has_pending(${account.agent_profile_id}::uuid)`)))throw new AppError(409,'CONFLICT','This bank setup changed or has a pending payout. Reload before approving it.');
    if(account.provider==='BACHS'&&account.status==='PENDING_PROVIDER'){
      if(!account.bank_details_envelope)throw new AppError(409,'CONFLICT','The saved bank details need a new secure submission.');
      const details=await decryptBankDetails(c.env,account.bank_details_envelope,account.user_id,account.institution_id,id.data);
      const provisioned=await provisionBachsBank(c.env,id.data,details);
      if(!provisioned.usable)throw new AppError(409,'CONFLICT','Bachs is still reviewing this bank recipient. Keep the request pending and check again after provider approval.');
      await db.execute(sql`update app_private.payout_account_setups set status='PENDING_REVIEW',connected_account_id=${provisioned.connectedAccountId},recipient_code=${provisioned.destinationId},updated_at=now() where id=${id.data}::uuid and status='PENDING_PROVIDER' and user_id=${account.user_id}::uuid`);
    }
  }
  const verified =
    d.decision === "APPROVED" && account.provider_mode === "live";
  const client = sqlClient(c.env);
  const reviewed = await client.transaction([
    client`select id from public.agent_profiles where id=${account.agent_profile_id}::uuid for update`,
    client`with reviewed as (
  update app_private.payout_account_setups s set status=${d.decision},review_note=${reason},reviewed_by=${user.id}::uuid,reviewed_at=now(),updated_at=now()
  where s.id=${id.data}::uuid and s.status in('PENDING_REVIEW','PENDING_PROVIDER') and (${d.decision}='REJECTED' or s.recipient_code is not null) and not app_private.payout_setup_has_pending(s.agent_profile_id) and exists(select 1 from public.agent_profiles p join public.agent_applications a on a.id=p.application_id where p.id=s.agent_profile_id and p.status='ACTIVE' and a.status='APPROVED') returning *
 ), linked as (
  update public.agent_applications a set bank_status=${verified ? "VERIFIED" : d.decision === "REJECTED" ? "REJECTED" : "PENDING"},bank_provider=reviewed.provider,bank_recipient_code=case when ${verified} then reviewed.recipient_code else null end,bank_account_name=reviewed.account_name,bank_account_last4=reviewed.account_last4,updated_at=now() from reviewed where a.id=reviewed.application_id and a.bank_recipient_code is null returning a.id
 ), audited as (
  insert into app_private.audit_events(actor_user_id,university_id,action,target_type,target_id,request_id,outcome,metadata) select ${user.id}::uuid,reviewed.institution_id,'payout.account_reviewed','payout_account',reviewed.id::text,${c.get("requestId") ?? null},'succeeded',${JSON.stringify({ decision: d.decision, reason, consentConfirmed:d.ownershipConfirmed===true||d.confirmed===true,ownershipConfirmed: d.ownershipConfirmed === true, providerMode: account.provider_mode })}::jsonb from reviewed returning id
 ) select reviewed.id from reviewed where exists(select 1 from audited)`,
  ]);
  if (!reviewed[1]?.length)
    throw new AppError(
      409,
      "CONFLICT",
      "This setup changed, has a pending payout, or was already reviewed. Reload before continuing.",
    );
  return c.json({ account: await accountById(c.env, id.data) });
});
