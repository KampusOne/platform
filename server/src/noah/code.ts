import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { database, firstRow } from "../lib/database";
import { AppError } from "../lib/errors";
import { seal, unseal } from "../lib/sealed";

/**
 * Noah's way into the code: he can search and read it, and propose a change as a pull request.
 * The project's own checks run on it, and only the owner's confirmation puts it live.
 */
const PURPOSE = "noah-connections", API = "https://api.github.com";
/** Settings, workflows, keys and database history are never edited from a chat. */
const closed = /^(?:\.github\/|\.git|database\/|server\/wrangler|.*(?:package-lock\.json|\.env|\.pem|\.jks|\.keystore)$|.*secret)/i;
export type Edit = { path: string; find: string; replace: string };
type Access = { repo: string; token: string };

export async function codeAccess(env: Bindings): Promise<Access | null> {
  const row = firstRow(await database(env).execute<{ repo: string | null; token: string | null }>(sql`select github_repo repo,github_token_cipher token from app_private.noah_settings where singleton`));
  const token = row?.token ? await unseal(env, PURPOSE, row.token) : null;
  return row?.repo && token ? { repo: row.repo, token } : null;
}
async function call<T>(access: Access, method: string, path: string, body?: unknown, accept = "application/vnd.github+json"): Promise<T> {
  const response = await fetch(API + path, { method, headers: { Authorization: "Bearer " + access.token, Accept: accept, "User-Agent": "campus-one-noah", "X-GitHub-Api-Version": "2022-11-28", ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15_000) });
  if (response.status === 404) throw new AppError(404, "NOT_FOUND", "GitHub does not know that file or change.");
  if (response.status === 401) throw new AppError(409, "CONFLICT", "GitHub refused the key. Create a new one and save it under Noah and Slack.");
  if (response.status === 403 || response.status === 429) throw new AppError(409, "CONFLICT", "GitHub refused this. The key may miss a permission, or GitHub is asking for a short pause.");
  if (!response.ok) throw new AppError(409, "CONFLICT", "GitHub could not do that (" + response.status + ").");
  return (accept.includes("raw") ? await response.text() : response.status === 204 ? null : await response.json()) as T;
}
const need = async (env: Bindings) => { const access = await codeAccess(env); if (!access) throw new AppError(409, "CONFLICT", "The code is not connected yet. Open Noah and Slack in the dashboard and add a GitHub key first."); return access; };
const place = (path: string) => { const clean = path.trim().replace(/^\/+/, ""); if (!clean || clean.length > 240 || /\.\.|[\s?#]/.test(clean)) throw new AppError(400, "BAD_REQUEST", "That is not a file in the project."); return clean; };

/** Saves the key after checking that it really opens the project. */
export async function saveCodeAccess(env: Bindings, actor: string, value: { repo: string; token: string } | null) {
  if (value) {
    const found = await call<{ full_name: string; permissions?: { push?: boolean } }>(value, "GET", "/repos/" + value.repo);
    if (found.permissions && found.permissions.push === false) throw new AppError(409, "CONFLICT", "This key can read the project but not propose changes. Give it Contents and Pull requests with read and write.");
  }
  await database(env).execute(sql`update app_private.noah_settings set github_repo=${value?.repo ?? null},github_token_cipher=${value ? await seal(env, PURPOSE, value.token) : null},updated_by=${actor}::uuid,updated_at=now() where singleton`);
}
export async function codeStatus(env: Bindings) {
  const row = firstRow(await database(env).execute<{ repo: string | null; on: boolean }>(sql`select github_repo repo,github_token_cipher is not null "on" from app_private.noah_settings where singleton`));
  return row?.on ? { connected: true, repo: row.repo } : { connected: false, repo: null };
}

export async function findCode(env: Bindings, words: string, folder?: string) {
  const access = await need(env), query = '"' + words.replace(/"/g, " ").trim().slice(0, 120) + '" repo:' + access.repo + (folder ? " path:" + place(folder) : "");
  const found = await call<{ total_count: number; items: { path: string; text_matches?: { fragment: string }[] }[] }>(access, "GET", "/search/code?per_page=12&q=" + encodeURIComponent(query), undefined, "application/vnd.github.text-match+json");
  return { total: found.total_count, files: found.items.map((item) => ({ path: item.path, near: item.text_matches?.[0]?.fragment.slice(0, 260) })) };
}
const LINES = 220;
export async function readCode(env: Bindings, path: string, from = 1, to?: number) {
  const access = await need(env), clean = place(path);
  if (/\.env|\.pem|\.jks|keystore/i.test(clean)) throw new AppError(403, "FORBIDDEN", "Key files are never read.");
  const text = await call<string>(access, "GET", "/repos/" + access.repo + "/contents/" + clean.split("/").map(encodeURIComponent).join("/"), undefined, "application/vnd.github.raw+json"), lines = text.split("\n");
  const start = Math.max(1, Math.floor(from)), end = Math.min(lines.length, Math.max(start, Math.floor(to ?? start + LINES - 1)), start + LINES - 1);
  return { path: clean, lines: lines.length, from: start, to: end, text: lines.slice(start - 1, end).map((line, index) => start + index + "| " + (line.length > 900 ? line.slice(0, 900) + "…" : line)).join("\n").slice(0, 26_000) };
}
export async function listCode(env: Bindings, folder: string) {
  const access = await need(env), clean = folder.trim().replace(/^\/+|\/+$/g, "");
  const rows = await call<{ name: string; type: string; size: number }[]>(access, "GET", "/repos/" + access.repo + "/contents/" + (clean ? place(clean).split("/").map(encodeURIComponent).join("/") : ""));
  return Array.isArray(rows) ? rows.slice(0, 300).map((row) => (row.type === "dir" ? row.name + "/" : row.name + " (" + Math.ceil(row.size / 1024) + " KB)")) : ["That is a file. Read it instead."];
}
/** Checks that every edit fits the file as it is now, before the owner is asked anything. */
export async function checkEdits(env: Bindings, edits: Edit[]) {
  const access = await need(env), files = new Map<string, string>();
  for (const edit of edits) {
    const path = place(edit.path);
    if (closed.test(path)) throw new AppError(403, "FORBIDDEN", path + " holds settings, keys or database history, so it is not changed from a chat.");
    const text = files.get(path) ?? await call<string>(access, "GET", "/repos/" + access.repo + "/contents/" + path.split("/").map(encodeURIComponent).join("/"), undefined, "application/vnd.github.raw+json");
    const times = text.split(edit.find).length - 1;
    if (!edit.find.trim() || times !== 1) throw new AppError(409, "CONFLICT", times ? "The text to replace appears " + times + " times in " + path + ". Include more of the lines around it." : "The text to replace is not in " + path + " exactly as written. Read the file again and copy it without the line numbers.");
    files.set(path, text.replace(edit.find, () => edit.replace));
  }
  return files;
}
/** One commit on a new branch and a pull request. Nothing reaches students until it is released. */
export async function openFix(env: Bindings, fix: { title: string; why: string; edits: Edit[] }) {
  const access = await need(env), repo = "/repos/" + access.repo, files = await checkEdits(env, fix.edits);
  const { default_branch: main } = await call<{ default_branch: string }>(access, "GET", repo), head = (await call<{ object: { sha: string } }>(access, "GET", repo + "/git/ref/heads/" + main)).object.sha;
  const base = (await call<{ tree: { sha: string } }>(access, "GET", repo + "/git/commits/" + head)).tree.sha;
  const tree = await call<{ sha: string }>(access, "POST", repo + "/git/trees", { base_tree: base, tree: [...files].map(([path, content]) => ({ path, mode: "100644", type: "blob", content })) });
  const commit = await call<{ sha: string }>(access, "POST", repo + "/git/commits", { message: fix.title + "\n\n" + fix.why, tree: tree.sha, parents: [head] });
  const branch = "noah/" + new Date().toISOString().slice(0, 10) + "-" + fix.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) + "-" + commit.sha.slice(0, 5);
  await call(access, "POST", repo + "/git/refs", { ref: "refs/heads/" + branch, sha: commit.sha });
  const pull = await call<{ number: number; html_url: string }>(access, "POST", repo + "/pulls", { title: fix.title, head: branch, base: main, body: fix.why + "\n\nPrepared by Noah and approved by the owner. The checks below decide whether it can be released." });
  return { number: pull.number, url: pull.html_url, files: files.size };
}
/** Checks that also fail without any change, so they do not stop a repair. */
const known = /^(?:phone-ui|Workers Builds:.*|Vercel.*)$/i;
export async function fixStatus(env: Bindings, number: number) {
  const access = await need(env), repo = "/repos/" + access.repo;
  const pull = await call<{ title: string; state: string; merged: boolean; html_url: string; head: { sha: string; ref: string } }>(access, "GET", repo + "/pulls/" + number);
  const runs = await call<{ check_runs: { name: string; status: string; conclusion: string | null }[] }>(access, "GET", repo + "/commits/" + pull.head.sha + "/check-runs?per_page=100");
  const real = runs.check_runs.filter((run) => !known.test(run.name)), failed = real.filter((run) => run.status === "completed" && !["success", "skipped", "neutral"].includes(run.conclusion ?? "")).map((run) => run.name), running = real.filter((run) => run.status !== "completed").map((run) => run.name);
  return { number, title: pull.title, url: pull.html_url, branch: pull.head.ref, sha: pull.head.sha, state: pull.merged ? "released" : pull.state, passed: real.length - failed.length - running.length, running, failed, ready: pull.state === "open" && real.length > 0 && !failed.length && !running.length };
}
export async function releaseFix(env: Bindings, number: number) {
  const access = await need(env), status = await fixStatus(env, number);
  if (status.state === "released") return "That repair is already live.";
  if (!status.branch.startsWith("noah/")) throw new AppError(403, "FORBIDDEN", "Noah releases only the repairs he prepared himself.");
  if (!status.ready) throw new AppError(409, "CONFLICT", status.failed.length ? "These checks failed: " + status.failed.join(", ") + ". It was not released." : "The checks are still running: " + status.running.slice(0, 5).join(", ") + ". Try again when they finish.");
  // The words in brackets keep the build system from making a new Android app for every repair.
  await call(access, "PUT", "/repos/" + access.repo + "/pulls/" + number + "/merge", { merge_method: "merge", sha: status.sha, commit_title: status.title + " [no apk]", commit_message: "Repair prepared by Noah and released by the owner. [no apk]" });
  return "Released. The server updates itself in about five minutes. Phones get server changes at once; a change to the app itself needs the next app version.";
}
export async function dropFix(env: Bindings, number: number) {
  const access = await need(env), status = await fixStatus(env, number);
  if (!status.branch.startsWith("noah/")) throw new AppError(403, "FORBIDDEN", "Noah closes only the repairs he prepared himself.");
  await call(access, "PATCH", "/repos/" + access.repo + "/pulls/" + number, { state: "closed" });
  return "Closed. Nothing was changed.";
}
