/** Money is stored in kobo. Dates are always shown in Lagos time. */
const lagos = "Africa/Lagos";
const whole = new Intl.NumberFormat("en-NG", { maximumFractionDigits: 0 });
const two = new Intl.NumberFormat("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const make = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: lagos, ...options });
const dayKey = make({ year: "numeric", month: "2-digit", day: "2-digit" });
const clock = make({ hour: "2-digit", minute: "2-digit" });
const shortDay = make({ day: "numeric", month: "short" });
const longDay = make({ day: "numeric", month: "short", year: "numeric" });

export const number = (value: unknown) => { const n = Number(value ?? 0); return Number.isFinite(n) ? n : 0; };
export const count = (value: unknown) => whole.format(number(value));
export function money(kobo: unknown) {
  const naira = number(kobo) / 100;
  return `${naira < 0 ? "-" : ""}₦${(Number.isInteger(naira) ? whole : two).format(Math.abs(naira))}`;
}
export function short(value: number) {
  const size = Math.abs(value), cut = (by: number, mark: string) => `${Number((value / by).toFixed(size / by >= 100 ? 0 : 1))}${mark}`;
  return size >= 1e9 ? cut(1e9, "B") : size >= 1e6 ? cut(1e6, "M") : size >= 1e4 ? cut(1e3, "K") : whole.format(value);
}
export const percent = (part: number, all: number) => all > 0 ? `${Math.round(part / all * 100)}%` : "0%";
export const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
export const minutes = (total: number) => total >= 60 ? `${Math.floor(total / 60)} h ${Math.round(total % 60)} min` : `${Math.round(total)} min`;

const at = (value: unknown) => {
  if (value === null || value === undefined || value === "") return null;
  const text = String(value), date = new Date(/^\d{4}-\d\d-\d\d$/.test(text) ? `${text}T12:00:00Z` : /^\d{4}-\d\d-\d\d \d\d:\d\d/.test(text) && !/(?:[+-]\d\d(?::?\d\d)?|Z)$/.test(text) ? `${text.replace(" ", "T")}Z` : text.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00"));
  return Number.isNaN(date.getTime()) ? null : date;
};
export function day(value: unknown) {
  const date = at(value);
  return date ? (date.getUTCFullYear() === new Date().getUTCFullYear() ? shortDay : longDay).format(date) : "Not set";
}
export function when(value: unknown) {
  const date = at(value);
  if (!date) return "Never";
  const now = new Date(), key = dayKey.format(date), time = clock.format(date);
  if (key === dayKey.format(now)) return `Today, ${time}`;
  if (key === dayKey.format(new Date(now.getTime() - 864e5))) return `Yesterday, ${time}`;
  return `${day(value)}, ${time}`;
}
export function ago(value: unknown) {
  const date = at(value);
  if (!date) return "";
  const passed = Math.round((new Date().getTime() - date.getTime()) / 60000);
  return passed < 1 ? "now" : passed < 60 ? `${passed} min` : passed < 1440 ? `${Math.floor(passed / 60)} h` : passed < 10080 ? `${Math.floor(passed / 1440)} d` : day(value);
}
/** `2026-12-28T09:00` in Lagos, which is always one hour ahead of UTC, for a date and time box. */
export const localInput = (value: unknown) => { const date = at(value); return date ? new Date(date.getTime() + 36e5).toISOString().slice(0, 16) : ""; };
export const fromLocalInput = (value: string) => value ? new Date(`${value}:00+01:00`).toISOString() : null;
export const today = () => new Date(new Date().getTime() + 36e5).toISOString().slice(0, 10);

/** WAITING_ON_STUDENT becomes "Waiting on student". */
export const words = (value: unknown) => { const text = String(value ?? "").replace(/[_-]+/g, " ").trim().toLowerCase(); return text ? text[0]!.toUpperCase() + text.slice(1) : ""; };
export const initials = (value: unknown) => String(value ?? "").split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]!.toUpperCase()).join("") || "K1";
export const kobo = (naira: string | number) => Math.round(Number(String(naira).replace(/[₦,\s]/g, "")) * 100);
export const naira = (value: unknown) => String(number(value) / 100);
export const slug = (value: string) => value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 110);
