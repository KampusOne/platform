import type { Bindings } from "../types";

/** The dashboard's own address, from the reviewed list of allowed origins. */
export const adminOrigin = (env: Bindings) => env.ALLOWED_ORIGINS.split(",").map((origin) => origin.trim()).find((origin) => /^https:\/\/[0-9a-f]{32}\./.test(origin)) ?? "https://kampusone-platform-preview.vercel.app";
export const naira = (kobo: number) => "₦" + (kobo / 100).toLocaleString("en-NG", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
export const count = (value: number, one: string, many = one + "s") => value.toLocaleString("en-NG") + " " + (value === 1 ? one : many);
export const percent = (now: number, before: number) => (before ? (now >= before ? "up " : "down ") + Math.abs(Math.round(((now - before) / before) * 100)) + "%" : now ? "nothing before to compare with" : "no change");
