import { creatorError } from "./lib/creator-errors";
import {sharedEntry} from "./routes/shared-entry";
import { writingReviewRoutes } from "./routes/writing-review";
import { eventRoutes } from "./routes/events";
import { storyRoutes } from "./routes/stories";
import {campusRoutes} from "./routes/campus";
import { liveRoutes } from "./routes/live";
import { previewRoutes } from "./routes/link-preview";
import {imageProcessingPublicKey} from './lib/image-processing-auth';
import {validateStorageEnv} from './lib/storage-env';
import {tutorialStorageRoutes} from './routes/tutorial-storage';
import {featuredBrandRoutes} from './routes/featured-brands';
import {websiteRoutes} from './routes/website';
import { mapCaptureRoutes } from "./routes/map-capture";
import { discoveryRoutes } from './routes/discovery';
import {mapRoutes} from './routes/maps';
import {discountRoutes} from './routes/discounts';
import {campusAdminRoutes} from "./routes/campus-admin";
import { peopleRoutes } from "./routes/people";
import { voiceRoutes } from "./routes/voice";
import { messageRoutes } from "./routes/messages";
import { giphyRoutes } from "./routes/giphy";
import { slackRoutes } from "./routes/slack";
import { mapEditorRoutes, mapRegistryRoutes } from "./routes/map-editor";
import { publicBadgeAdminRoutes, publicBadgeProfileRoutes } from "./routes/public-badges";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { requestId } from "hono/request-id";
import { mediaAwareSecureHeaders } from "./middleware/security-headers";
import { readPerformance } from "./middleware/read-performance";
import { bodyLimit } from "hono/body-limit";

import { appControls } from "./lib/app-controls";
import { allowedOrigins, getPublicConfig, readiness } from "./lib/config";
import { setting } from "./lib/platform-settings";
import { database } from "./lib/database";
import { AppError, errorResponse } from "./lib/errors";
import { hashPassword, verifyPassword } from "./lib/security";
import { emailPreferencesRoutes } from "./routes/broadcasts";
import { payoutSetupRoutes } from "./routes/payout-setup";
import { notificationRoutes } from "./routes/notifications";
import { purchaseReviewRoutes } from "./routes/purchase-reviews";
import { authRoutes } from "./routes/auth";
import {trustedVendorRoutes} from './routes/trusted-vendors';
import {usageRoutes} from './routes/usage';
import { studentRoutes } from "./routes/student";
import { tutorCommerceRoutes } from './routes/tutor-commerce';
import { feedPostRoutes } from "./routes/feed-posts";
import { feedExperienceRoutes } from "./routes/feed-experience";
import { studentActivityRoutes } from "./routes/student-activities";
import { agentRoutes } from "./routes/agents";
import { adminRoutes } from "./routes/admin";
import { paymentRoutes } from "./routes/payments";
import { accountRoutes } from "./routes/account";
import { mediaRoutes } from "./routes/media";
import { calendarRoutes } from "./routes/calendar";
import { learningRoutes } from "./routes/learning";
import {examRoutes} from './routes/exams';
import { applicationRoutes } from "./routes/applications";
import { manageRoutes } from "./routes/manage";
import { aiRoutes } from "./routes/ai";
import { communityRoutes } from "./routes/communities";
import { socialAuthRoutes } from "./routes/social-auth";
import { analyticsRoutes } from "./routes/analytics";
import type { Bindings, Variables } from "./types";

export const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

app.use("*", requestId());
app.use("*", readPerformance);
app.use("*",async(c,next)=>{validateStorageEnv(c.env);await next();});
app.use("*", mediaAwareSecureHeaders);
app.use("/v1/*", async (c, next) => {
  const isMediaUpload =
    c.req.path === "/v1/media" || c.req.path === "/v1/media/";
  const rawPostVideoUpload =
    isMediaUpload &&
    c.req.query("kind") === "post" &&
    (c.req.header("Content-Type") ?? "").toLowerCase().startsWith("video/");
  const isVoiceTranscription =
    c.req.path === "/v1/ai/transcribe" || c.req.path === "/v1/ai/transcribe/";
  const isMessagePart=c.req.method==='PUT' && /^\/v1\/media\/message-uploads\/[0-9a-f-]{36}\/parts\/\d+$/.test(c.req.path);
  // Up to 160k UTF-16 units, including non-ASCII and escaped JSON.
  const isWritingDraft = c.req.method === "POST" && c.req.path === "/v1/writing-review";
  // A single scanned page is capped at 2,500,000 base64 characters by the receiver.
  const isScanPage = c.req.method === "POST" && /^\/v1\/ai\/document-pages\/?$/.test(c.req.path);
  // A reviewed campus file can hold 40,000 vertices.
  const isCampusDataset = c.req.method === "POST" && /^\/v1\/maps\/admin\/campuses\/[0-9a-f-]{36}\/dataset\/?$/i.test(c.req.path);
  const isMapDeploy = c.req.method === "POST" && /^\/v1\/map-editor\/campuses\/[0-9a-f-]{36}\/deploy\/?$/i.test(c.req.path);
  const maxSize = isMapDeploy ? 4 * 1024 * 1024 : isCampusDataset ? 2 * 1024 * 1024 : isScanPage ? 2_500_000 + 4096 : isWritingDraft ? 1024 * 1024 : c.req.method==="POST" && c.req.path==="/v1/learning/grade-plans/scan" ? 3 * 1024 * 1024 : c.req.method==="POST" && c.req.path==="/v1/writing-review/extract" ? 5 * 1024 * 1024 : c.req.method==="POST" && c.req.path==="/v1/campus/rooms" ? 800 * 1024 : isMessagePart ? 5 * 1024 * 1024 : rawPostVideoUpload
    ? 50 * 1024 * 1024 + 4096
    : isMediaUpload
      ? 10 * 1024 * 1024 + 4096
      : isVoiceTranscription
        ? 8 * 1024 * 1024 + 4096
        : 256 * 1024;
  return bodyLimit({
    maxSize,
    onError: () => {
      throw new AppError(
        413,
        "BAD_REQUEST",
        rawPostVideoUpload
          ? "Post videos can be up to 50 MB. Trim or choose a smaller video."
          : isVoiceTranscription
            ? "Voice recordings can be up to 8 MB. Record a shorter message."
            : "This upload or request is too large.",
      );
    },
  })(c, next);
});
app.use("/v1/*", async (context, next) => {
  const origins = allowedOrigins(context.env);
  return cors({
    origin: (origin) => (origins.has(origin) ? origin : undefined),
    allowMethods: ["GET", "POST", "PATCH", "PUT", "DELETE", "HEAD", "OPTIONS"],
    allowHeaders: ["Authorization", "Content-Type", "Cache-Control", "Range", "X-Request-Id", "X-Device-Label", "X-Admin-Bootstrap-Token"],
    exposeHeaders: ["X-Request-Id", "Accept-Ranges", "Content-Range", "Content-Length", "Content-Encoding"], credentials: true, maxAge: 86400,
  })(context, next);
});
app.route("/s",sharedEntry);
app.get("/", (context) => context.json({ service: "kampusone-api", message: "KampusOne privileged API boundary", documentation: "/v1/config/public", requestId: context.get("requestId") }));
app.get("/health/live", (context) => context.json({ status: "ok" as const, service: "kampusone-api" as const, environment: context.env.ENVIRONMENT, requestId: context.get("requestId") }));
app.get('/health/image-processing-key',async context=>{
  if(!context.env.JWT_SECRET)return context.json({keys:[]},503);
  context.header('Cache-Control','public,max-age=60');
  return context.json({keys:[await imageProcessingPublicKey(context.env.JWT_SECRET)]});
});
// Readiness must prove the database can answer, not merely that DATABASE_URL exists.
app.get("/health/ready", async (context) => {
  const configured = readiness(context.env);
  let databaseReady = configured.checks.database;
  if (databaseReady) {
    try {
      await database(context.env).execute(sql`select 1 as ok`);
    } catch {
      databaseReady = false;
    }
  }
  const checks = { ...configured.checks, database: databaseReady };
  const ready = Object.values(checks).every(Boolean);
  return context.json(
    { status: ready ? "ready" : "not_ready", checks, agentPayoutsEnabled:context.env.BACHS_AGENT_PAYOUTS_ENABLED==='true',requestId: context.get("requestId") },
    ready ? 200 : 503,
  );
});
app.get("/health/crypto", async (context) => {
  if (context.env.ENVIRONMENT !== "local") return errorResponse(context, 404, "NOT_FOUND", "The requested resource does not exist.");
  const probePassword = "KampusOne Worker runtime crypto probe";
  const hash = await hashPassword(probePassword);
  const verified = await verifyPassword(probePassword, hash);
  if (!verified) return errorResponse(context, 500, "INTERNAL_ERROR", "Password hashing runtime verification failed.");
  return context.json({ status: "ok" as const, algorithm: "pbkdf2-sha256" as const, requestId: context.get("requestId") });
});
// The synthetic pilot runs on an isolated database. It refuses to start with real payments.
app.use("/v1/*", async (c, next) => {
  if (c.env.SYNTHETIC_PILOT === "true") {
    if (c.env.ENVIRONMENT !== "staging" || c.env.PAYMENTS_ENABLED === "true" || c.env.PAYOUTS_ENABLED === "true")
      return errorResponse(c, 503, "PROVIDER_UNAVAILABLE", "Test configuration needs review.");
    const path = c.req.path.replace(/\/+$/, "");
    if ((path.startsWith("/v1/auth/") && !["/v1/auth/login", "/v1/auth/logout", "/v1/auth/refresh"].includes(path)) ||
        /^\/v1\/(?:payments|payouts|broadcasts|website|admin\/bootstrap)(?:\/|$)/.test(path))
      return errorResponse(c, 403, "FORBIDDEN", "Only invited test accounts can use this build. Payments and email are off.");
  }
  await next();
});
app.get("/v1/config/public", async (context) => {
  const controls = await setting(context.env, "app_controls");
  return context.json({ ...getPublicConfig(context.env), ...(controls.notice ? { notice: controls.notice } : {}) });
});
app.use("/v1/*", appControls);
app.use("/v1/*", async (c, next) => {
  if (/^\/v1\/(account|media|learning|applications|manage|communities)(\/|$)/.test(c.req.path) && c.env.UNIFIED_SCHEMA_READY !== "true")
    throw new AppError(503, "PROVIDER_UNAVAILABLE", "This service is being connected. Please try again shortly.");
  await next();
});
app.route("/v1/campus",campusRoutes);
app.route("/v1/events", eventRoutes);
app.route("/v1/writing-review", writingReviewRoutes);
app.route("/v1/stories", storyRoutes);
app.route("/v1/analytics", analyticsRoutes);
app.route('/v1/maps',mapRoutes);
app.route('/v1/map-capture',mapCaptureRoutes);
app.route('/v1/map-registry',mapRegistryRoutes);
app.route('/v1/map-editor',mapEditorRoutes);
app.route('/v1/discounts',discountRoutes);
app.route("/v1/notifications", notificationRoutes);
app.route("/v1/purchase-review-reminders", purchaseReviewRoutes);
app.route("/v1/email", emailPreferencesRoutes);
app.route("/v1/payout-setup", payoutSetupRoutes);
app.route('/v1/tutor-commerce',tutorCommerceRoutes);
app.route("/v1/auth", authRoutes);
// Additive conversation features preserve the original read/deletion authorization.
app.route("/v1/student/feed", studentActivityRoutes);
app.route("/v1/student/feed", feedExperienceRoutes);
app.route("/v1/student/feed", feedPostRoutes);
app.route("/v1/student", publicBadgeProfileRoutes);
app.route("/v1/student", studentRoutes);
app.route("/v1/agents", agentRoutes);
app.route("/v1/admin/public-badges", publicBadgeAdminRoutes);
app.route("/v1/admin", adminRoutes);
app.route("/v1/payments", paymentRoutes);
app.route("/v1/account", accountRoutes);
app.route("/v1/people", peopleRoutes);
app.route("/v1/voice", voiceRoutes);
app.route("/v1/messages", messageRoutes);
app.route("/v1/chat/giphy", giphyRoutes);
app.route("/v1/slack", slackRoutes);
app.route("/v1/live", liveRoutes);
app.route("/v1/link-preview", previewRoutes);
app.route("/v1/discovery", discoveryRoutes);
app.route("/v1/media", mediaRoutes);
app.route("/v1/learning", learningRoutes);
app.route("/v1/tutorial-storage",tutorialStorageRoutes);
app.route('/v1/featured-brands',featuredBrandRoutes);
app.route('/v1/website',websiteRoutes);
app.route('/v1/exams',examRoutes);
app.route("/v1/calendar", calendarRoutes);
app.route("/v1/campus-admin",campusAdminRoutes);
app.route("/v1/applications", applicationRoutes);
app.route('/v1/trusted-vendors',trustedVendorRoutes);
app.route('/v1/usage',usageRoutes);
app.route("/v1/manage", manageRoutes);
app.route("/v1/ai", aiRoutes);
app.route("/v1/communities", communityRoutes);
app.route("/v1/auth/social", socialAuthRoutes);
app.notFound((context) => errorResponse(context, 404, "NOT_FOUND", "The requested resource does not exist."));
app.onError((error, context) => {
  const quota = creatorError(error);
  if (quota) return errorResponse(context, quota.status, quota.code, quota.message, quota.details);
  if (error instanceof AppError) return errorResponse(context, error.status, error.code, error.message, error.details);
  const message = error instanceof Error ? error.message : "";
  const databaseQuotaUnavailable =
    /exceeded the quota/i.test(message) || /HTTP status 402/i.test(message);
  // Never log database payloads: they may include private identity or message data.
  console.error(JSON.stringify({ level: "error", event: "request.failed", requestId: context.get("requestId"), method: context.req.method, path: context.req.path, errorName: error.name, errorCode: typeof (error as Error & { code?: unknown }).code === "string" ? (error as Error & { code?: unknown }).code : undefined }));
  if (databaseQuotaUnavailable)
    return errorResponse(
      context,
      503,
      "PROVIDER_UNAVAILABLE",
      "KampusOne is temporarily unavailable. Please try again shortly.",
    );
  return errorResponse(context, 500, "INTERNAL_ERROR", "The service could not complete this request.");
});
