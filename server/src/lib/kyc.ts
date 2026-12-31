import { sql } from "drizzle-orm";
import { database, firstRow } from "./database";
import { AppError } from "./errors";
import { ageOn } from "./platform-policy";
import { agentIntakeReady } from "./agent-intake";
import type { Bindings } from "../types";
export async function requireFullKyc(
  env: Bindings,
  applicationId: string,
  requireBank = true,
) {
  if (!requireBank) {
    const manualReady = firstRow(await database(env).execute<{ ready: boolean }>(sql`select to_regclass('app_private.agent_manual_approvals') is not null as ready`));
    if (manualReady?.ready) {
      const manual = firstRow(await database(env).execute<{ user_id: string; manually_reviewed: boolean }>(sql`select a.user_id,true as manually_reviewed from public.agent_applications a join public.agent_application_details d on d.application_id=a.id join app_private.agent_manual_approvals r on r.application_id=a.id and r.institution_id=a.university_id and r.actor_user_id=a.reviewer_user_id and r.created_at=a.reviewed_at and r.details_hash=md5(to_jsonb(d)::text) where a.id=${applicationId}::uuid and a.status='APPROVED' and a.kyc_status='MANUALLY_VERIFIED' and r.actor_user_id<>a.user_id limit 1`));
      if (manual) return manual;
    }
  }
  const trusted=firstRow(await database(env).execute<{birth_date:string,user_id:string,bank_status:string}>(sql`select t.birth_date::text,a.user_id,a.bank_status from public.agent_applications a join app_private.trusted_vendor_intakes t on t.application_id=a.id join app_private.trusted_vendor_invites i on i.id=t.invite_id join public.users u on u.id=a.user_id where a.id=${applicationId}::uuid and a.agent_type='VENDOR' and a.status='APPROVED' and a.kyc_status='MANUALLY_VERIFIED' and a.phone_verified_at is not null and a.terms_accepted_at is not null and t.approved_at is not null and t.reviewed_by is not null and length(t.review_note)>=20 and i.revoked_at is null and i.institution_id=a.university_id and i.claimed_user_id=a.user_id and lower(i.email)=lower(u.email) and u.status='ACTIVE' and u.deleted_at is null and date_part('year',age(current_date,t.birth_date)) between 18 and 110`));
  if(trusted){if(requireBank&&trusted.bank_status!=='VERIFIED')throw new AppError(409,'KYC_REQUIRED','Complete bank verification first.');return trusted;}
  const row = firstRow(
    await database(env).execute<{
      birth_date: string;
      guardian_consent_at: string | null;
      guardian_reviewed_by: string | null;
      bank_status: string;
      kyc_status: string;
      documents: number;
      user_id: string;
      is_student: boolean;
      verified_person: boolean;
      phone_verified_at: string | null;
      terms_accepted_at: string | null;
      intake_version: string | null;
    }>(
      sql`select d.birth_date::text,d.guardian_consent_at,d.guardian_reviewed_by,a.bank_status,a.kyc_status,a.user_id,d.is_student,a.phone_verified_at,a.terms_accepted_at,d.role_details->>'intakeVersion' intake_version,exists(select 1 from app_private.verified_people v where v.user_id=a.user_id) verified_person,(select count(*)::int from public.media_objects m where m.owner_user_id=a.user_id and(m.institution_id is null or m.institution_id=a.university_id)and m.deleted_at is null and m.kind='kyc' and m.id in(d.identity_document_id,d.portrait_document_id,case when d.is_student then d.student_document_id else null end)) documents from public.agent_applications a join public.agent_application_details d on d.application_id=a.id where a.id=${applicationId}::uuid`,
    ),
  );
  if (
    !row ||
    ageOn(row.birth_date) < 16 ||
    row.documents !== (row.intake_version === "3" ? 1 : row.is_student ? 3 : 2) ||
    !row.verified_person ||
    !row.phone_verified_at ||
    !row.terms_accepted_at ||
    !["VERIFIED", "MANUALLY_VERIFIED"].includes(row.kyc_status) ||
    (requireBank && row.bank_status !== "VERIFIED")
  )
    throw new AppError(
      409,
      "KYC_REQUIRED",
      requireBank
        ? "Complete identity, document and bank verification first."
        : "Complete identity, document and telephone verification first.",
    );
  if (
    ageOn(row.birth_date) < 18 &&
    (!row.guardian_consent_at || !row.guardian_reviewed_by)
  )
    throw new AppError(
      409,
      "GUARDIAN_REQUIRED",
      "Guardian approval must be verified before activating this account.",
    );
  if (row.intake_version === "2" || row.intake_version === "3") {
    if (!(await agentIntakeReady(env)))
      throw new AppError(
        409,
        "KYC_REQUIRED",
        "Current identity review is being connected.",
      );
    const intake = firstRow(
      await database(env).execute<{
        identity_matches: boolean;
        business_evidence: boolean;
      }>(
        sql`select exists(select 1 from app_private.agent_identity_submissions s join app_private.verified_people v on v.user_id=s.user_id and v.identity_fingerprint=s.nin_fingerprint where s.application_id=a.id and s.user_id=a.user_id and s.institution_id=a.university_id and s.client_request_id::text=d.role_details->>'clientRequestId') identity_matches,(a.agent_type<>'VENDOR' or(jsonb_array_length(coalesce(d.role_details->'businessDocumentIds','[]'::jsonb))>0 and not exists(select 1 from jsonb_array_elements_text(coalesce(d.role_details->'businessDocumentIds','[]'::jsonb)) doc where not exists(select 1 from public.media_objects m where m.id=doc::uuid and m.owner_user_id=a.user_id and(m.institution_id is null or m.institution_id=a.university_id)and m.kind='kyc'and m.deleted_at is null)))) business_evidence from public.agent_applications a join public.agent_application_details d on d.application_id=a.id where a.id=${applicationId}::uuid`,
      ),
    );
    if (!intake?.identity_matches)
      throw new AppError(
        409,
        "KYC_REQUIRED",
        "Verify the NIN in the current application before approval.",
      );
    if (row.intake_version === "2" && !intake.business_evidence)
      throw new AppError(
        409,
        "KYC_REQUIRED",
        "Review the current school or business evidence before approval.",
      );
  }
  return row;
}

/** Identity approval is separate from bank/payout eligibility. */
export const requireAgentIdentity = (env: Bindings, applicationId: string) =>
  requireFullKyc(env, applicationId, false);
