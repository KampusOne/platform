// Written by server/scripts/settled-schema.mjs from the answers of the production database on 2026-12-29. Do not edit.
/** Questions about the schema that production answered with yes, and the names in the answer. Tables and functions are only ever added, so the answer stays. */
export const settledQuestions: Record<string, string[]> = {
  "select count(*)=3 as ready from information_schema.columns where table_schema='app_private' and table_name='website_waitlist' and column_name in('faculty','department','current_level')": [
    "ready"
  ],
  "select exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'feed_comments' and column_name = 'parent_comment_id') as ready": [
    "ready"
  ],
  "select exists(select 1 from information_schema.columns where table_schema='app_private' and table_name='agent_payout_settlements' and column_name='next_check_at') as ready": [
    "ready"
  ],
  "select exists(select 1 from information_schema.columns where table_schema='public' and table_name='agent_profiles' and column_name='public_details') as ready": [
    "ready"
  ],
  "select exists(select 1 from information_schema.columns where table_schema='public' and table_name='profiles' and column_name='public_badge_kind') as ready": [
    "ready"
  ],
  "select to_regclass('app_private.academic_import_usage') is not null as ready": [
    "ready"
  ],
  "select to_regclass('app_private.agent_identity_submissions') is not null and exists(select 1 from information_schema.columns where table_schema='public' and table_name='agent_application_drafts' and column_name='identity_envelope') as ready": [
    "ready"
  ],
  "select to_regclass('app_private.agent_manual_approvals') is not null as ready": [
    "ready"
  ],
  "select to_regclass('app_private.daily_app_reports') is not null and to_regclass('app_private.admin_record_events') is not null and to_regclass('app_private.operations_expenses') is not null as ready": [
    "ready"
  ],
  "select to_regclass('app_private.foreground_usage_samples')is not null foreground,to_regclass('public.direct_messages')is not null messages,to_regclass('app_private.email_recipients')is not null campaigns": [
    "foreground",
    "messages",
    "campaigns"
  ],
  "select to_regclass('app_private.foreground_usage_samples')is not null ready": [
    "ready"
  ],
  "select to_regclass('app_private.kira_receipt_outbox') is not null as ready": [
    "ready"
  ],
  "select to_regclass('app_private.managed_publishers') is not null as ready": [
    "ready"
  ],
  "select to_regclass('app_private.staff_access') is not null as available": [
    "available"
  ],
  "select to_regclass('app_private.staff_access')is not null ready": [
    "ready"
  ],
  "select to_regclass('app_private.staff_account_provisions')is not null and to_regclass('app_private.operations_documents')is not null and to_regclass('app_private.managed_publishers')is not null and exists(select 1 from information_schema.columns where table_schema='public'and table_name='product_events'and column_name='platform') ready": [
    "ready"
  ],
  "select to_regclass('app_private.student_grade_plans') is not null as ready": [
    "ready"
  ],
  "select to_regclass('app_private.tutorial_resource_views') is not null and to_regclass('app_private.tutorial_resource_likes') is not null and to_regclass('app_private.tutorial_resource_comments') is not null as ready": [
    "ready"
  ],
  "select to_regclass('app_private.verified_paystack_receipts')is not null ready,to_regclass('app_private.verified_collection_receipts')is not null and to_regclass('app_private.verified_bachs_receipts')is not null as collections_ready": [
    "ready",
    "collections_ready"
  ],
  "select to_regclass('public.feed_comment_likes') is not null and to_regprocedure('app_private.set_feed_comment_like(uuid,uuid,uuid,boolean)') is not null as ready": [
    "ready"
  ],
  "select to_regclass('public.feed_comments') is not null and to_regclass('public.feed_likes') is not null and to_regclass('public.feed_comment_likes') is not null and to_regclass('public.feed_reposts') is not null and exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'feed_posts' and column_name = 'quoted_post_id') as ready": [
    "ready"
  ],
  "select to_regclass('public.feed_post_views') is not null and exists(select 1 from information_schema.columns where table_schema='public' and table_name='feed_comments' and column_name='media_object_id') as ready": [
    "ready"
  ],
  "select to_regclass('public.official_calendar_versions') is not null as calendar, to_regclass('public.support_request_messages') is not null as support, to_regclass('app_private.admin_milestones_reached') is not null as milestones, to_regclass('app_private.website_waitlist') is not null as waitlist, to_regclass('app_private.android_download_events') is not null as downloads": [
    "calendar",
    "support",
    "milestones",
    "waitlist",
    "downloads"
  ],
  "select to_regclass('public.official_calendar_versions') is not null as ready": [
    "ready"
  ],
  "select to_regclass('public.product_events')is not null ready": [
    "ready"
  ],
  "select to_regclass('public.product_reviews') is not null as reviews": [
    "reviews"
  ],
  "select to_regclass('public.profile_follows') is not null and to_regclass('app_private.ai_subscriptions') is not null and exists(select 1 from information_schema.columns where table_schema='public' and table_name='timetable_entries' and column_name='occurs_on') as ready": [
    "ready"
  ],
  "select to_regclass('public.profile_post_notification_subscriptions') is not null as ready": [
    "ready"
  ],
  "select to_regclass('public.support_request_messages') is not null as ready": [
    "ready"
  ],
  "select to_regclass('public.user_blocks') is not null and to_regclass('public.direct_threads') is not null and to_regclass('public.direct_messages') is not null as ready": [
    "ready"
  ],
  "select to_regclass('public.user_blocks') is not null as ready": [
    "ready"
  ],
  "select to_regprocedure('app_private.approve_reviewed_agent(uuid,uuid,text,boolean,text,text)') is not null as ready": [
    "ready"
  ],
  "select to_regprocedure('app_private.create_ledger_payout(uuid,uuid,uuid,uuid)') is not null as ready": [
    "ready"
  ],
  "select to_regprocedure('app_private.create_priced_store_order(uuid,uuid,uuid,text,text)') is not null as ready": [
    "ready"
  ],
  "select to_regprocedure('app_private.create_quoted_kira_checkout(uuid,uuid,uuid,text,uuid,text,integer)') is not null as ready": [
    "ready"
  ],
  "select to_regprocedure('app_private.create_store_order_v3(uuid,uuid,uuid,uuid,text,uuid,text,text,text,text,numeric,numeric,text,jsonb,text,text)') is not null as ready": [
    "ready"
  ],
  "select to_regprocedure('app_private.kira_expiry_choice(uuid,uuid,timestamptz,boolean)') is not null as ready": [
    "ready"
  ],
  "select to_regprocedure('app_private.payout_setup_has_pending(uuid)') is not null as ready": [
    "ready"
  ],
  "select to_regprocedure('app_private.queue_due_purchase_review_notifications(uuid)') is not null as ready": [
    "ready"
  ],
  "select to_regprocedure('app_private.reconcile_payout_duty(uuid,uuid,bigint,text,uuid,text)') is not null and to_regprocedure('app_private.withdrawal_commission(bigint,jsonb)') is not null and to_regprocedure('app_private.record_bachs_agent_payout(uuid,text,bigint,bigint,text,text,text,text,timestamptz)') is not null as ready": [
    "ready"
  ],
  "select to_regprocedure('app_private.record_bachs_pricing_receipt(uuid,text,text,bigint,bigint,timestamptz)') is not null as ready": [
    "ready"
  ],
  "select to_regprocedure('app_private.record_material_receipt(text,bigint,bigint,timestamp with time zone)') is not null as ready": [
    "ready"
  ],
  "select to_regprocedure('app_private.record_priced_tutorial_receipt(text,bigint,bigint,timestamp with time zone)') is not null as ready": [
    "ready"
  ],
  "select to_regprocedure('app_private.record_rider_commission_receipt(text,bigint,bigint,timestamptz)') is not null as ready": [
    "ready"
  ],
  "select to_regprocedure('app_private.record_verified_refund(uuid,uuid,uuid,text,text,text,bigint,text,timestamp with time zone)') is not null as ready": [
    "ready"
  ],
  "select to_regprocedure('app_private.reserve_academic_import(uuid,uuid,uuid,text,integer,integer)') is not null as ready": [
    "ready"
  ],
  "select to_regprocedure('app_private.snapshot_collection_payment(text,bigint,jsonb)') is not null as ready": [
    "ready"
  ]
};
