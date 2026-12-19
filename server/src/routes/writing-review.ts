import { reportAccess, openReportCheckout } from "../lib/report-checkout";
import { Hono } from "hono";
import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import type { Bindings, Variables } from "../types";
import { currentUser, requireAuth } from "../middleware/auth";
import { database, firstRow } from "../lib/database";
import { input } from "../lib/input";
import { AppError } from "../lib/errors";
import { sha256 } from "../lib/security";
import { extractImages } from "unpdf";
import { scanImagePng } from "../lib/ai-pdf-reader";
import { inferenceEndpoint, paddleText } from "../lib/kira-inference";
import { extractAIPdf } from "../lib/ai-document";
import { reviewStyle, reviewProvider } from "../lib/writing-style";
import { resolveAIQuota } from "../lib/ai-quota";
import { requestWritingEstimate } from "../lib/writing-review-provider";

export const writingReviewRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
writingReviewRoutes.use("/*", requireAuth, async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  const user = currentUser(c);
  if (!user.universityId) throw new AppError(409, "CONFLICT", "Choose your university first.");
  await next();
});

async function enforceQuota(env: Bindings, actor: string, operation: string, cap = 10, window = 3600) {
  if (cap <= 0) throw new AppError(429, "RATE_LIMITED", "Reviews have reached their daily limit.");
  const quota = firstRow(await database(env).execute<{ allowed: boolean }>(sql`
    select app_private.consume_request_rate_limit(${operation},${await sha256(actor)},${cap},${window},${window}) as allowed
  `));
  if (!quota?.allowed) throw new AppError(429, "RATE_LIMITED", "Please wait before requesting another review.");
}

// Text extraction stays independent of optional, separately consented scan reading.
writingReviewRoutes.post("/extract", async (c) => {
  const user = currentUser(c);
  if (c.req.query("consent") !== "extract" || c.req.header("Content-Type") !== "application/pdf") {
    throw new AppError(400, "BAD_REQUEST", "Confirm that KampusOne may read the PDF.");
  }
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (bytes.length > 5 * 1024 * 1024) throw new AppError(413, "BAD_REQUEST", "Choose a PDF up to 5 MB.");
  await enforceQuota(c.env, user.id, "WRITING_PDF");
  try {
    // Keep the real page map separate. Draft text may itself contain [Page n].
    let text = "", skipped = 0, scanned = 0;
    const deadline = Date.now() + 38_000;
    const ocr = c.req.query("ocr") === "1" && inferenceEndpoint(c.env,"ocr");
    const pages: { page: number; start: number }[] = [];
    await extractAIPdf(bytes, {
      writingReview: true,
      async readScannedPage(document, n) {
        if (!ocr || scanned >= 8 || Date.now() > deadline - 2500) return null;
        // Scans must contain a single page image. Do not treat logos in a
        // multi-image page as a transcription of the whole document.
        const images = await extractImages(document,n).catch(() => []);
        if (images.length !== 1 || !images[0]) return null;
        scanned++;
        const png = await scanImagePng(images[0]).catch(() => null);
        if (!png || png.length > 8*1024*1024) return null;
        let data = "";
        for (let i=0;i<png.length;i+=8192) data += String.fromCharCode(...png.subarray(i,i+8192));
        return await paddleText(c.env,{mimeType:"image/png",data:btoa(data)},deadline) ?? null;
      },
      onPage(page, value) {
        if (!value) { skipped++; return; }
        if (text.length) text += "\n\n";
        pages.push({ page, start: text.length });
        text += value;
      },
    });
    if (text.length > 160000) throw new Error("Too long");
    return c.json({ text, pages, skipped });
  } catch {
    throw new AppError(422, "BAD_REQUEST", "Couldn’t extract a complete draft. Try a text PDF up to 120 pages and 160,000 characters or choose a Word file.");
  }
});

writingReviewRoutes.get("/status", async (c) => {
  const provider = reviewProvider(c.env, c.req.query("style") === "1");
  if (!provider) return c.json({ provider: null, access: null });
  return c.json({ provider: provider.provider, access: "free", ...("kind" in provider ? { kind: provider.kind } : {}) });
});

const hashSchema = z.string().regex(/^[0-9a-f]{64}$/);
writingReviewRoutes.get("/report", async (c) => {
  const d=hashSchema.safeParse(c.req.query("hash"));
  if(!d.success) throw new AppError(400,"BAD_REQUEST","Choose a valid document.");
  const u=currentUser(c);
  await enforceQuota(c.env,u.id,"REPORT_VERIFY",60);
  return c.json(await reportAccess(c.env,u,d.data));
});
writingReviewRoutes.post("/report",async(c)=>{
  const {hash}=await input(c,z.object({hash:hashSchema}).strict());
  const u=currentUser(c);
  await enforceQuota(c.env,u.id,"REPORT_START");
  return c.json(await openReportCheckout(c.env,u,hash));
});

writingReviewRoutes.post("/", async (c) => {
  const config = reviewProvider(c.env, c.req.query("style") === "1");
  if (!config) throw new AppError(503, "FEATURE_DISABLED", "AI writing checks are not available yet.");
  const user = currentUser(c);
  const data = await input(c, z.object({
    requestId: z.string().uuid(), text: z.string().trim().min(1).max(160000),
    provider: z.literal(config.provider), consent: z.literal(true),
  }).strict());
  const db = database(c.env);
  await enforceQuota(c.env, user.id, "WRITING_ESTIMATE");
  const digest = await sha256(data.text);
  // One actor, university and draft per id. Replays consume no extra provider calls.
  const key=sql`id=${data.requestId}::uuid and institution_id=${user.universityId}::uuid
    and user_id=${user.id}::uuid and document_hash=${digest} and provider=${config.provider}`;
  const claim=firstRow(await db.execute(sql`
    insert into app_private.writing_review_requests as r(id,institution_id,user_id,provider,document_hash,state)
      values(${data.requestId}::uuid,${user.universityId}::uuid,${user.id}::uuid,${config.provider},${digest},'running')
      on conflict(id) do update set state='running',updated_at=now() where
      r.user_id=excluded.user_id and r.institution_id=excluded.institution_id and r.provider=excluded.provider
      and r.document_hash=excluded.document_hash and (r.state='failed' or
      (r.state='running' and r.updated_at<now()-interval '90 seconds')) returning id`));
  if(!claim) {
    const prior=firstRow(await db.execute<{result:unknown}>(sql`select result from app_private.writing_review_requests where ${key} and state='complete'`));
    if(prior)return c.json({estimate:prior.result});
    throw new AppError(409,"CONFLICT","This request is in progress or belongs to another draft.");
  }
  const owned = sql`id=${data.requestId}::uuid and institution_id=${user.universityId}::uuid
    and user_id=${user.id}::uuid and document_hash=${digest} and state='running'`;
  let estimate: Awaited<ReturnType<typeof requestWritingEstimate | typeof reviewStyle>>;
  try {
    if ("kind" in config) {
      estimate = await reviewStyle(c.env, data.requestId, data.text, async () => {
        const limits = await resolveAIQuota(c.env, user);
        if (!limits.unlimited) await enforceQuota(c.env, user.id, "WRITING_DAILY", limits.user, 86400);
        await enforceQuota(c.env, "all", "WRITING_DAILY_GLOBAL", limits.global, 86400);
      });
    } else estimate = await requestWritingEstimate(config, data.requestId, digest, data.text);
  } catch (error) {
    await db.execute(sql`update app_private.writing_review_requests set state='failed',updated_at=now() where ${owned}`);
    throw error;
  }
  const saved = firstRow(await db.execute(sql`
    update app_private.writing_review_requests set state='complete',updated_at=now(),result=${JSON.stringify(estimate)}::jsonb
    where ${owned} and updated_at>now()-interval '90 seconds' returning id
  `));
  if (!saved) throw new AppError(409, "CONFLICT", "The review timed out. Please retry this draft.");
  return c.json({ estimate });
});
