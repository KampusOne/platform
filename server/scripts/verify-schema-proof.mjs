import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const compatibleVersion = "20260930190000_live_legacy_prerequisites";
const compatiblePrerequisites = new Set([
  "20260925110000_notification_sound_catalogue",
  "20260928120500_profile_activity_dismissals_and_demo_retirement",
]);
const manifest = JSON.parse(readFileSync(new URL("../../database/verification/2026-09-30-migration-manifest.json", import.meta.url), "utf8"));

export const groups = {
  december29: ["20261229100000_lesson_files", "20261229101000_voice_calls", "20261229120000_noah_desk", "20261229121000_account_deletion", "20261229125000_slack_state", "20261229130000_email_design", "20261229140000_reach_and_trending", "20261229150000_noah_follow_through", "20261229160000_support_mail", "20261229170000_newsroom", "20261229180000_year_summary", "20261229210000_room_for_ten_thousand", "20261229220000_noah_notes"],
  tutorialRelease: ["20261228130000_tutorial_engagement"],
  noahRelease: [
    "20261228090000_job_health",
    "20261228100000_platform_settings",
    "20261228101000_content_moderation",
    "20261228102000_noah_operations",
    "20261228103000_website_visits",
    "20261228104000_article_search_fields",
    "20261228105000_delivery_fee_by_distance",
    "20261228106000_song_library",
    "20261228107000_map_editors_and_sync",
    "20261228108000_kira_memories",
    "20261228109000_plan_gifts",
    "20261228110000_copy_school_prices",
    "20261228111000_content_files",
    "20261228112000_email_batches",
  ],
  communityExperience: ["20261017183000_alumni_public_badges"],
  campusRelease: ["20261017120000_campus_release","20261017121000_multi_vendor_checkout"],
  exclusiveRoles: ["20261015110000_exclusive_agent_roles"],
  commerceNotifications: ["20261014200000_commerce_notifications"],
  paymentRecovery: ["20261014160000_verified_store_payment_recovery"],
  campusLandmarks: ["20261013233000_uniben_field_records_correction"],
  agentBanks: [
    '20261013190000_agent_withdrawal_commission',
    '20261013200000_delivery_checkout_recovery',
    '20261013205000_bachs_bank_details',
    '20261013210000_bachs_agent_banks_and_payouts',
    '20261013213000_payout_reconciliation_schedule',
  ],
  screenFixes: ["20261010130000_default_product_categories", "20261010140000_bachs_collection_cutover"],
  cache: ["20261010120000_versioned_read_cache"],
  current: [
    "20261007080000_uniben_bank_sports_ground_truth",
    "20261007123000_community_feed_and_native_push",
    "20261009001000_uniben_reference_pois",
    "20261009100000_bachs_pricing_psychology",
    "20261009100000_payment_idempotency_inbox",
    "20261009120000_class_alarm_daily_mute",
  ],
  followup: ["20261006190000_alarm_categories_and_assessments","20261006191000_direct_storage_uploads"],
  october6: [
    '20261006100000_community_subscription_requests',
    '20261006101000_verified_vendor_publication',
    '20261006102000_large_private_documents',
    '20261006110000_customer_paid_provider_fees',
    '20261006120000_exam_schedules_and_awareness',
    '20261006130000_acquisition_and_featured_brands',
    '20261006140000_tutorial_video_storage',
    '20261006150000_public_website',
    '20261006160000_multi_source_campus_maps',
  ],
  october4: JSON.parse(readFileSync(new URL('../../database/verification/2026-10-04-correction-manifest.json',import.meta.url),'utf8')).migrations.map(m=>m.version),
  experience: JSON.parse(readFileSync(new URL('../../database/verification/2026-10-03-experience-manifest.json',import.meta.url),'utf8')).migrations.map(m=>m.version),
  october: JSON.parse(readFileSync(new URL('../../database/verification/2026-10-01-october-manifest.json',import.meta.url),'utf8')).migrations.map(m=>m.version),
  platform: manifest.migrations
    .filter(migration => migration.version >= "20260921000000" && !compatiblePrerequisites.has(migration.version))
    .map(migration => migration.version),
  corrections: [
    "20260921100000_operations_permissions_academic",
    "20260921110000_ai_history_and_streak_activity",
    "20260921120000_publishing_capabilities",
    "20260921130000_academic_publication",
    "20260921140000_notification_delivery",
    "20260921150000_broadcasts",
    "20260921160000_payout_setup",
    "20260921170000_application_checks",
    "20260921180000_idempotent_timetable_import",
    "20260921180000_feed_social_interactions",
    "20260921183000_feed_post_likes",
    "20260921184500_feed_comment_likes",
    "20260921200000_feed_comment_replies",
    "20260922140000_feed_conversation_experience",
    "20260924000000_student_ai_profiles",
    "20260925090000_calendar_and_campus_places",
    "20260925100000_campus_map_foundation",
    "20260925110000_notification_sound_catalogue",
    "20260925120000_community_push_delivery",
    "20260925130000_programme_metadata",
  ],
  phase3: ["20260912200000_phase_3_commerce_foundation"],
  unified: [
    "20260913200000_unified_student_platform",
    "20260913210000_timetable_course_alarm_sync",
    "20260913220000_ai_requests",
    "20260913230000_community_workflows",
    "20260913240000_verified_identity_and_resources",
    "20260913250000_one_time_alarms",
  ],
};

export function agentPayoutsConfiguredOff(source){
  const productionVars=/"vars"\s*:\s*\{([\s\S]*?)\}/.exec(source)?.[1]??'';
  return /"BACHS_AGENT_PAYOUTS_ENABLED"\s*:\s*"false"/.test(productionVars);
}
export function verifySchemaProof(proof, group, loadMigration) {
  const required = groups[group];
  if (!required) throw new Error("Unknown migration proof group");
  if (
    proof?.environment !== "production" ||
    proof?.projectId !== "rough-breeze-36415261" ||
    proof?.branchId !== "br-quiet-butterfly-ayrj264q" ||
    proof?.database !== "neondb" ||
    proof?.approval?.productionMigrationApproved !== true ||
    !Number.isFinite(Date.parse(proof?.approval?.at)) ||
    !Number.isFinite(Date.parse(proof?.verifiedAt)) ||
    Date.parse(proof.verifiedAt) < Date.parse(proof.approval.at) ||
    proof?.checks?.[group] !== "passed" ||
    proof?.checks?.fixturesRolledBack !== true ||
    !Array.isArray(proof?.migrations)
  ) throw new Error("Approved and verified production migration proof is required");
  if(group==='campusLandmarks'&&(proof?.checks?.protectedMapDataUnchanged!==true||proof?.checks?.replaySafety!=='passed'||proof?.checks?.transactionalCacheInvalidation!=='passed'))throw new Error('Landmark correction requires replay, map preservation and cache invalidation proof');
  const bankEditingOnly=group==='agentBanks'&&proof?.releaseMode==='BANK_EDITING_ONLY';
  if(bankEditingOnly&&(
    proof?.approval?.payoutsDeferredByUser!==true||
    proof?.checks?.newBachsAgentTransfersDisabled!==true||
    proof?.provider?.bankNameLookup!=='passed'||
    !agentPayoutsConfiguredOff(readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8'))
  ))throw new Error('Bank editing release requires explicit payout deferral and disabled Bachs agent transfers');
  if(group==='agentBanks'&&(
    proof?.rehearsal?.parentBranchId!=='br-quiet-butterfly-ayrj264q'||
    !/^br-[a-z0-9-]+$/.test(proof?.rehearsal?.branchId??'')||
    proof.rehearsal.branchId===proof.branchId||
    proof?.checks?.isolatedBranchRehearsal!=='passed'||
    proof?.checks?.bankRevisionIsolation!=='passed'||
    proof?.checks?.payoutIdempotencyAndRecovery!=='passed'||
    proof?.provider?.name!=='BACHS'||
    !bankEditingOnly&&proof?.provider?.liveConnectEnabled!==true||
    proof?.provider?.bankNameLookup!=='passed'||
    !bankEditingOnly&&proof?.provider?.verifiedAgentBankPayout!=='passed'
  ))throw new Error('Bachs Connect activation, a verified agent bank payout and isolated bank/payout rehearsal are required before an APK release');
  if (group === "cache" && (
    proof?.rehearsal?.parentBranchId !== "br-quiet-butterfly-ayrj264q" ||
    !/^br-[a-z0-9-]+$/.test(proof?.rehearsal?.branchId ?? "") ||
    proof.rehearsal.branchId === proof.branchId ||
    proof?.checks?.isolatedBranchRehearsal !== "passed" ||
    proof?.checks?.transactionalInvalidation !== "passed" ||
    proof?.checks?.privatePrivileges !== "passed"
  )) throw new Error("Isolated cache rehearsal, transactional invalidation and private privilege evidence are required");
  if ((group === "current" || group === "screenFixes") && (
    proof?.rehearsal?.parentBranchId !== "br-quiet-butterfly-ayrj264q" ||
    !/^br-[a-z0-9-]+$/.test(proof?.rehearsal?.branchId ?? "") ||
    proof.rehearsal.branchId === proof.branchId ||
    proof?.checks?.isolatedBranchRehearsal !== "passed" ||
    proof?.checks?.existingAccountCountsPreserved !== true ||
    proof?.checks?.mediaAndBookingsPreserved !== true ||
    proof?.checks?.financialRecordsPreserved !== true ||
    proof?.checks?.durableReplayGuards !== "passed" ||
    proof?.checks?.privatePrivileges !== "passed"
  )) throw new Error("Isolated current-release rehearsal and data-preservation evidence are required");
  if ((group === "platform" || group === "experience") && (
    proof?.rehearsal?.parentBranchId !== "br-quiet-butterfly-ayrj264q" ||
    !/^br-[a-z0-9-]+$/.test(proof?.rehearsal?.branchId ?? "") ||
    proof.rehearsal.branchId === proof.branchId ||
    proof?.checks?.currentLiveBranchRehearsal !== "passed" ||
    proof?.checks?.existingAccountCountsPreserved !== true ||
    proof?.checks?.mediaAndBookingsPreserved !== true ||
    proof?.checks?.privatePrivileges !== "passed"
  )) throw new Error("Current production branch rehearsal and data-preservation evidence are required");
  if ((group === "october4" || group === "october6" || group === "followup") && (
    proof?.rehearsal?.parentBranchId !== "br-quiet-butterfly-ayrj264q" ||
    !/^br-[a-z0-9-]+$/.test(proof?.rehearsal?.branchId ?? "") ||
    proof.rehearsal.branchId === proof.branchId ||
    proof?.checks?.isolatedBranchRehearsal !== "passed" ||
    proof?.checks?.existingAccountCountsPreserved !== true ||
    proof?.checks?.mediaAndBookingsPreserved !== true ||
    proof?.checks?.communityProjectionsPreserved !== true ||
    proof?.checks?.agentApprovalProjectionsPreserved !== true ||
    proof?.checks?.bankAndPayoutBoundaryUnchanged !== true ||
    proof?.checks?.privatePrivileges !== "passed"
  )) throw new Error("Isolated correction rehearsal and data-preservation evidence are required");
  for (const version of required) {
    // Never claim the original SQL ran when only its compatible prerequisites
    // were applied. Accept the specifically reviewed replacement only when its
    // exact source and the supersession are both recorded in production proof.
    const replaced = compatiblePrerequisites.has(version) &&
      proof.supersededPrerequisites?.some(item => item.version === version && item.by === compatibleVersion);
    const verifiedVersion = replaced ? compatibleVersion : version;
    const records = proof.migrations.filter((item) => item.version === verifiedVersion);
    if (records.length !== 1 || !/^[a-f0-9]{40}$/.test(records[0].sourceBlobSha)) {
      throw new Error(`Missing or invalid proof for ${version}`);
    }
    const bytes = Buffer.from(loadMigration(verifiedVersion));
    const actual = createHash("sha1")
      .update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
    if (actual !== records[0].sourceBlobSha) {
      throw new Error(`Migration ${version} changed after verification; obtain new proof`);
    }
  }
  return required.length;
}

// This validates a dated operator attestation, not a new live database probe.
// Existing GitHub migration-proof variables remain supported by the workflow.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = new URL("../../", import.meta.url);
  try {
    const proofFile = process.argv[2] === "december29" ? "production-20261229-december.json" : process.argv[2] === "tutorialRelease" ? "production-20261228-tutorial-release.json" : process.argv[2] === "noahRelease" ? "production-20261228-noah-release.json" : process.argv[2] === "communityExperience" ? "production-20261017-community-experience.json" : process.argv[2] === "campusRelease" ? "production-20261017-campus-release.json" : process.argv[2] === "exclusiveRoles" ? "production-20261015-exclusive-agent-roles.json" : process.argv[2] === "commerceNotifications" ? "production-20261014-commerce-notifications.json" : process.argv[2] === "paymentRecovery" ? "production-20261014-payment-recovery.json" : process.argv[2] === "campusLandmarks" ? "production-20261013-field-records.json" : process.argv[2] === "agentBanks" ? "production-20261013-agent-banks.json" : process.argv[2] === "screenFixes" ? "production-20261010-screen-fixes.json" : process.argv[2] === "cache" ? "production-20261010-cache.json" : process.argv[2] === "current" ? "production-20261009-current.json" : process.argv[2] === "followup" ? "production-20261006-followup.json" : process.argv[2] === "october6" ? "production-20261006-release.json" : process.argv[2] === "october4" ? "production-20261004-corrections.json" : process.argv[2] === "experience" ? "production-20261003-experience.json" : process.argv[2] === "october" ? "production-20261001-october.json" : process.argv[2] === "platform" ? "production-20261001-platform.json" : process.argv[2] === "corrections" ? "production-20260921-corrections.json" : "production-20260920.json";
    const proof = JSON.parse(readFileSync(new URL(`database/verification/${proofFile}`, root), "utf8"));
    const count = verifySchemaProof(proof, process.argv[2], (version) =>
      readFileSync(new URL(`database/neon/migrations/${version}.sql`, root)));
    console.log(`Verified recorded production proof: ${process.argv[2]} (${count} migration files).`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Migration proof verification failed");
    process.exitCode = 1;
  }
}
