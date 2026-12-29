import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import type { Bindings } from "../types";
import { database, firstRow } from "./database";
import { AppError } from "./errors";
import { standardDelivery } from "./pricing";

const kobo = (maximum: number) => z.number().int().min(0).max(maximum);
/** Riders are paid the whole fee, and the ledger keeps it in steps of ₦50. */
const fifty = (minimum: number, maximum: number) => z.number().int().min(minimum).max(maximum).multipleOf(5_000, "Use steps of ₦50.");
const word = z.string().trim().min(2).max(60);
/** What one plan offers. The server enforces the numbers and the app shows the list. */
const plan = (start: { name: string; benefits: string[]; messages: number; studySessions: number; studyMonthly: boolean; imports: number; voiceSeconds: number }) => {
  const shape = z.object({
  name: z.string().trim().min(2).max(40).default(start.name),
  benefits: z.array(z.string().trim().min(3).max(90)).min(1).max(10).default(start.benefits),
  /** Kira messages in any 15 minutes. */
  messages: z.number().int().min(1).max(500).default(start.messages),
  studySessions: z.number().int().min(0).max(5000).default(start.studySessions),
  /** Off: the number is a one-time trial. On: it starts again every month. */
  studyMonthly: z.boolean().default(start.studyMonthly),
  imports: z.number().int().min(0).max(500).default(start.imports),
  voiceSeconds: z.number().int().min(10).max(600).default(start.voiceSeconds),
  }).strict();
  return shape.default(() => shape.parse({}));
};

/** Every setting staff can change without a deployment, with its safe starting value. */
export const settingSchemas = {
  delivery_fee: z.object({
    minimumKobo: fifty(50_000, 500_000).default(standardDelivery.minimumKobo),
    maximumKobo: fifty(50_000, 500_000).default(standardDelivery.maximumKobo),
    includedMetres: z.number().int().min(0).max(20_000).default(standardDelivery.includedMetres),
    perKilometreKobo: kobo(500_000).default(standardDelivery.perKilometreKobo),
    includedItems: z.number().int().min(1).max(100).default(standardDelivery.includedItems),
    perExtraItemKobo: kobo(200_000).default(standardDelivery.perExtraItemKobo),
    heavyGrams: z.number().int().min(100).max(200_000).default(standardDelivery.heavyGrams),
    perExtraKilogramKobo: kobo(200_000).default(standardDelivery.perExtraKilogramKobo),
    roundToKobo: fifty(5_000, 50_000).default(standardDelivery.roundToKobo),
    unknownMetres: z.number().int().min(0).max(20_000).default(standardDelivery.unknownMetres),
  }).strict().refine((value) => value.maximumKobo >= value.minimumKobo, "The highest fee must not be below the lowest."),
  newsletter: z.object({ publisherId: z.string().uuid().nullable().default(null) }).strict(),
  moderation: z.object({
    automatic: z.boolean().default(true),
    blockedWords: z.array(word).max(200).default([]),
    allowedWords: z.array(word).max(200).default([]),
  }).strict(),
  app_controls: z.object({
    marketplace: z.boolean().default(true), kira: z.boolean().default(true), feedPosting: z.boolean().default(true),
    stories: z.boolean().default(true), voiceRooms: z.boolean().default(true), signups: z.boolean().default(true), payments: z.boolean().default(true),
    notice: z.string().trim().max(300).default(""),
  }).strict(),
  /** Free, Standard and Pro are sold today. Squad and Premium are shown in the app and start when their checkout opens. */
  plans: z.object({
    free: plan({ name: "Free", messages: 15, studySessions: 5, studyMonthly: false, imports: 5, voiceSeconds: 60, benefits: ["Timetables, alarms and exam countdown", "Campus map, feed and communities", "Materials, marketplace and Padi", "Kira chat, notes and practice quizzes", "Two audio overviews every three days"] }),
    squad: plan({ name: "Squad", messages: 25, studySessions: 20, studyMonthly: true, imports: 10, voiceSeconds: 120, benefits: ["Four students, each with a separate account", "Everything in Free", "Try Standard study tools with lower limits", "Turn notes into flashcards and audio lessons"] }),
    standard: plan({ name: "Standard", messages: 30, studySessions: 40, studyMonthly: true, imports: 15, voiceSeconds: 180, benefits: ["Everything in Free", "More document imports and study sessions", "Audio lessons and flashcards from notes"] }),
    pro: plan({ name: "Pro", messages: 60, studySessions: 100, studyMonthly: true, imports: 30, voiceSeconds: 300, benefits: ["Everything in Standard", "Longer conversations and larger sources", "In-depth practice quizzes and explanations", "Two-voice podcast overviews"] }),
    premium: plan({ name: "Premium", messages: 120, studySessions: 300, studyMonthly: true, imports: 60, voiceSeconds: 300, benefits: ["Everything in Pro", "Higher audio and video limits", "Extended research across notebooks", "Priority help from the support team"] }),
  }).strict(),
  kira: z.object({
    /** Best answers use the larger open model. Faster answers use the smaller one and cost about half. */
    answers: z.enum(["best", "faster"]).default("best"),
    /** Expressive tries the most natural voice first and falls back to the standard one. */
    voice: z.enum(["standard", "expressive"]).default("expressive"),
    /**
     * Characters the standard voice may read in one day, for everyone together. 0 means no limit. Raise it on a paid Cloudflare plan.
     * A thousand characters cost more than a quarter of the free daily allowance, which Kira's and Noah's answers share.
     */
    voiceCharacters: z.number().int().min(0).max(5_000_000).default(1_000),
    studyNotice: z.string().trim().min(10).max(200).default("Study answers can take 1 to 5 minutes while Kira reads and checks your material."),
    assistantName: z.string().trim().min(2).max(30).default("Kira"),
    extraGuidance: z.string().trim().max(1500).default(""),
  }).strict(),
} as const;
export type SettingKey = keyof typeof settingSchemas;
export type Setting<K extends SettingKey> = z.infer<(typeof settingSchemas)[K]>;
type Saved = { value: unknown; revision: number; updatedAt: string | null };

// One isolate serves many requests. A change reaches every isolate within half a minute.
const FRESH = 30_000;
let cached: { at: number; rows: Map<string, Saved> } | null = null;

async function load(env: Bindings) {
  try {
    const rows = await database(env).execute<{ key: string; value: unknown; revision: number; updated_at: string }>(sql`select key,value,revision,updated_at from app_private.platform_settings`);
    cached = { at: Date.now(), rows: new Map(rows.rows.map((row) => [row.key, { value: row.value, revision: row.revision, updatedAt: row.updated_at }])) };
  } catch {
    // Before the migration, or during an outage, the safe starting values apply.
    cached = { at: Date.now() - FRESH + 5_000, rows: cached?.rows ?? new Map() };
  }
  return cached!.rows;
}
async function rows(env: Bindings, fresh = false) {
  // Each request reads for itself: work started by one request must not be awaited by another.
  return !fresh && cached && Date.now() - cached.at < FRESH ? cached.rows : load(env);
}
function parse<K extends SettingKey>(key: K, value: unknown): Setting<K> {
  const parsed = settingSchemas[key].safeParse(value ?? {});
  return (parsed.success ? parsed.data : settingSchemas[key].parse({})) as Setting<K>;
}

export async function setting<K extends SettingKey>(env: Bindings, key: K): Promise<Setting<K>> {
  return parse(key, (await rows(env)).get(key)?.value);
}
export async function settingRecord<K extends SettingKey>(env: Bindings, key: K) {
  const saved = (await rows(env, true)).get(key);
  return { key, value: parse(key, saved?.value), revision: saved?.revision ?? 0, updatedAt: saved?.updatedAt ?? null };
}
export async function saveSetting<K extends SettingKey>(env: Bindings, actor: string, key: K, value: unknown, revision: number, reason: string) {
  const parsed = settingSchemas[key].safeParse(value);
  if (!parsed.success) throw new AppError(400, "BAD_REQUEST", parsed.error.issues[0]?.message ?? "Check the values and try again.");
  const saved = firstRow(await database(env).execute<{ revision: number | null }>(sql`select app_private.save_platform_setting(${actor}::uuid,${key},${JSON.stringify(parsed.data)}::jsonb,${revision},${reason}) as revision`));
  if (!saved?.revision) throw new AppError(409, "CONFLICT", "Someone else changed this setting. Reload it and try again.");
  cached = null;
  return { key, value: parsed.data as Setting<K>, revision: saved.revision, updatedAt: new Date().toISOString() };
}
export const forgetSettings = () => { cached = null; };
