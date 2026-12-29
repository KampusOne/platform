import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { database, firstRow } from "./database";
import { requireEmailProvider, sendMail } from "./email";
import { AppError } from "./errors";
import { generateOtp, hashOtp } from "./security";

type Purpose = "ACADEMIC" | "IDENTITY" | "DELETION";
type Owner = { id: string; email: string };
function digest(env: Bindings, owner: Owner, purpose: Purpose, code: string) {
  return hashOtp(env, JSON.stringify(["profile", owner.id, owner.email, purpose, code]));
}

export async function requestProfileCode(env: Bindings, owner: Owner, purpose: Purpose) {
  requireEmailProvider(env);
  const code = generateOtp();
  const tokenHash = await digest(env, owner, purpose, code);
  // Using a single upsert prevents parallel requests from racing past the cooldown.
  const sent = firstRow(
    await database(env).execute(sql`
    insert into app_private.profile_change_codes as previous (user_id, purpose, token_hash)
    select id, ${purpose}, ${tokenHash} from public.users
    where id=${owner.id}::uuid and email=${owner.email} and email_verified_at is not null and deleted_at is null
    on conflict (user_id) do update set
      purpose=excluded.purpose, token_hash=excluded.token_hash,
      sent_at=now(), used_at=null, attempts=0,
      sends=case when previous.window_start <= now()-interval '1 hour' then 1 else previous.sends+1 end,
      window_start=case when previous.window_start <= now()-interval '1 hour' then now() else previous.window_start end
    where previous.sent_at<=now()-interval '60 seconds'
      and (previous.sends<8 or previous.window_start<=now()-interval '1 hour')
    returning user_id
  `),
  );
  if (!sent)
    throw new AppError(
      429,
      "RATE_LIMITED",
      "Wait a minute before requesting another code. Check that your account email is verified.",
    );
  await sendMail(env, {
    to: owner.email,
    code,
    kind: purpose === "ACADEMIC" ? "academic-change" : purpose === "DELETION" ? "account-deletion" : "identity-change",
    idempotencyKey: "profile-change-" + crypto.randomUUID(),
  });
}

export async function verifyProfileCode(env: Bindings, owner: Owner, purpose: Purpose, code?: string) {
  if (!code) throw new AppError(403, "FORBIDDEN", "Confirm this change with a code from your account email.");
  const hash = await digest(env, owner, purpose, code);
  const result = firstRow(
    await database(env).execute<{ accepted: boolean }>(sql`
    update app_private.profile_change_codes set
      attempts=attempts+1,
      used_at=case when token_hash=${hash} then now() else null end
    where user_id=${owner.id}::uuid and purpose=${purpose}
      and attempts<5 and used_at is null and sent_at>now()-interval '10 minutes'
    returning used_at is not null as accepted
  `),
  );
  if (!result?.accepted)
    throw new AppError(
      400,
      "BAD_REQUEST",
      "That code is incorrect, expired or already used. Check your latest email or request a new code.",
    );
}
