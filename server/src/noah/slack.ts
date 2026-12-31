import { AppError } from "../lib/errors";

const text = new TextEncoder();
export const SLACK_API = "https://slack.com/api/";
const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");

/** Slack signs every request. An old or altered request is refused before it is read. */
export async function signedBySlack(secret: string, headers: Headers, body: string, now = Date.now()) {
  const stamp = headers.get("X-Slack-Request-Timestamp") ?? "", supplied = headers.get("X-Slack-Signature") ?? "";
  if (!/^\d{9,12}$/.test(stamp) || Math.abs(now / 1000 - Number(stamp)) > 300 || !/^v0=[0-9a-f]{64}$/.test(supplied)) return false;
  const key = await crypto.subtle.importKey("raw", text.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = "v0=" + hex(await crypto.subtle.sign("HMAC", key, text.encode("v0:" + stamp + ":" + body)));
  let difference = 0;
  for (let index = 0; index < expected.length; index++) difference |= expected.charCodeAt(index) ^ supplied.charCodeAt(index);
  return difference === 0;
}

export type SlackReply = Record<string, unknown> & { ok: boolean; error?: string; needed?: string; provided?: string; /** What the token may do, as Slack reports it with each answer. */ scopes?: string[]; /** Seconds to wait after "ratelimited". */ wait?: number };
/** Slack reads JSON only for methods that write. For these it ignores a JSON body, so they get form fields. */
const FORM_METHODS = /^(?:conversations\.(?:list|info|members|history)|users\.(?:conversations|info|list)|bots\.info|auth\.test|team\.info)$/;
export async function slack(token: string, method: string, body: Record<string, unknown> = {}): Promise<SlackReply> {
  const form = FORM_METHODS.test(method);
  const response = await fetch(SLACK_API + method, {
    method: "POST", signal: AbortSignal.timeout(8000),
    headers: { Authorization: "Bearer " + token, "Content-Type": form ? "application/x-www-form-urlencoded; charset=utf-8" : "application/json; charset=utf-8" },
    body: form ? new URLSearchParams(Object.entries(body).filter(([, value]) => value !== undefined && value !== null).map(([key, value]) => [key, String(value)])).toString() : JSON.stringify(body),
  });
  if (response.status === 429) return { ok: false, error: "ratelimited", wait: Number(response.headers.get("Retry-After")) || 30 };
  if (!response.ok) throw new AppError(503, "PROVIDER_UNAVAILABLE", "Slack did not answer. Try again shortly.");
  const reply = (await response.json()) as SlackReply, granted = response.headers.get("X-OAuth-Scopes");
  return granted ? { ...reply, scopes: granted.split(",").map((scope) => scope.trim()).filter(Boolean) } : reply;
}

export type Chart = { title: string; type: "bar" | "line" | "pie"; distinct?: boolean; unit?: "naira" | "count"; points: { label: string; value: number }[]; compare?: { name: string; values: number[] } };
export type Block = Record<string, unknown>;
const cut = (value: string, length: number) => (value.length > length ? value.slice(0, length - 1) + "…" : value);

export function chartBlock(chart: Chart): Block | null {
  const valid = chart.points.filter((point) => Number.isFinite(point.value));
  // Summing adjacent distinct counts could count the same person twice.
  const trim = chart.distinct && valid.length > 20;
  const points = trim ? valid.slice(-20) : valid;
  if (!points.length) return null;
  const title = trim ? cut(chart.title, 32) + " (last 20 points)" : cut(chart.title, 50);
  if (chart.type === "pie") {
    const segments = points.filter((point) => point.value > 0).slice(0, 12).map((point) => ({ label: cut(point.label, 20), value: point.value }));
    return segments.length ? { type: "data_visualization", title, chart: { type: "pie", segments } } : null;
  }
  // Slack takes twenty points. Group longer additive series.
  const step = Math.ceil(points.length / 20), grouped = Array.from({ length: Math.ceil(points.length / step) }, (_, index) => {
    const part = points.slice(index * step, index * step + step);
    return { label: cut(part[0]!.label, 20), value: Math.round(part.reduce((sum, point) => sum + point.value, 0) * 100) / 100 };
  });
  const seen = new Map<string, number>(), data = grouped.map((point) => { const count = (seen.get(point.label) ?? 0) + 1; seen.set(point.label, count); return count > 1 ? { ...point, label: cut(point.label, 16) + " " + count } : point; });
  return { type: "data_visualization", title, chart: { type: chart.type, series: [{ name: chart.unit === "naira" ? "Naira" : "Total", data }], axis_config: { categories: data.map((point) => point.label), ...(chart.unit === "naira" ? { y_label: "Naira" } : {}) } } };
}

export type ActionCard = { id: string; kind: string; title: string; preview: { lines: { label: string; value: string }[]; body?: string | undefined; warning?: string | undefined; people?: { id: string; name: string }[] | undefined }; status: string; result?: string | null };
/** A change Noah prepared. Nothing happens until a permitted person presses the first button. */
export function actionBlocks(action: ActionCard): Block[] {
  const lines = action.preview.lines.slice(0, 10).map((line) => "*" + line.label + ":* " + line.value).join("\n");
  return [
    { type: "header", text: { type: "plain_text", text: cut(action.title, 150), emoji: false } },
    ...(lines ? [{ type: "section", text: { type: "mrkdwn", text: cut(lines, 2900) } }] : []),
    ...(action.preview.body ? [{ type: "section", text: { type: "mrkdwn", text: cut(action.preview.body.split("\n").map((line) => ">" + line).join("\n"), 2900) } }] : []),
    ...(action.preview.warning ? [{ type: "context", elements: [{ type: "mrkdwn", text: cut(action.preview.warning, 600) }] }] : []),
    action.status === "PENDING"
      ? { type: "actions", block_id: "noah:" + action.id, elements: [
          { type: "button", style: "primary", action_id: "noah_confirm", value: action.id, text: { type: "plain_text", text: "Confirm", emoji: false } },
          { type: "button", action_id: "noah_cancel", value: action.id, text: { type: "plain_text", text: "Cancel", emoji: false } },
        ] }
      : { type: "context", elements: [{ type: "mrkdwn", text: cut(action.result ?? action.status, 600) }] },
  ];
}

export type Outgoing = { channel: string; text: string; blocks?: Block[]; thread?: string | null };
/** Falls back to plain words when a workspace does not show a newer block yet. */
export async function postSlack(token: string, message: Outgoing) {
  const body = { channel: message.channel, text: cut(message.text, 3000), unfurl_links: false, unfurl_media: false, ...(message.thread ? { thread_ts: message.thread } : {}) };
  const first = await slack(token, "chat.postMessage", { ...body, ...(message.blocks?.length ? { blocks: message.blocks.slice(0, 48) } : {}) });
  if (first.ok || !/invalid_blocks|unsupported|msg_blocks_too_long/.test(first.error ?? "") || !message.blocks) return first;
  // A picture that Slack cannot fetch becomes a link to it.
  const plain = message.blocks.map((block) => (block.type === "image" ? { type: "section", text: { type: "mrkdwn", text: "<" + String(block.image_url) + "|Open the picture>" } } : block)).filter((block) => ["header", "section", "context", "actions", "divider"].includes(String(block.type)));
  return slack(token, "chat.postMessage", { ...body, ...(plain.length ? { blocks: plain } : {}) });
}

export const slackProblem = (error: string | undefined) => ({
  invalid_auth: "Slack did not accept the saved bot token. Paste the keys again.", not_authed: "Slack did not accept the saved bot token. Paste the keys again.", account_inactive: "That Slack app was removed from the workspace. Install it again and paste the new keys.",
  token_revoked: "That Slack token was revoked. Reinstall the app and paste the new one.", token_expired: "That Slack token has expired. Reinstall the app and paste the new one.", missing_scope: "The Slack app is missing a permission.", no_permission: "The Slack app is missing a permission.",
  not_in_channel: "Noah is not in that channel. In Slack, open the channel and send: /invite @Noah", channel_not_found: "Noah cannot see that channel. If it is private, open it in Slack and send: /invite @Noah", is_archived: "That channel is archived. Choose another one.",
  restricted_action: "Your workspace does not let apps post in that channel.", ekm_access_denied: "Your workspace blocks apps from reading channels.", ratelimited: "Slack is limiting requests. Try again in a minute.", unreachable: "Slack did not answer. Try again in a minute.",
}[error ?? ""] ?? "Slack refused the request and said “" + (error ?? "unknown error") + "”.");

/** One link creates the whole app in the owner's workspace with the right addresses and permissions. */
export function slackManifest(api: string) {
  const manifest = {
    _metadata: { major_version: 2, minor_version: 1 },
    display_information: { name: "Noah", description: "Runs KampusOne operations with you.", background_color: "#1f2a24" },
    features: {
      app_home: { home_tab_enabled: false, messages_tab_enabled: true, messages_tab_read_only_enabled: false },
      bot_user: { display_name: "Noah", always_online: true },
      slash_commands: [{ command: "/noah", url: api + "/v1/slack/commands", description: "Ask Noah about KampusOne", usage_hint: "how are sales this week?", should_escape: false }],
    },
    oauth_config: { scopes: { bot: ["app_mentions:read", "chat:write", "chat:write.public", "channels:read", "channels:join", "channels:history", "groups:read", "groups:history", "im:history", "im:read", "im:write", "commands", "reactions:write", "users:read", "files:read"] } },
    settings: {
      event_subscriptions: { request_url: api + "/v1/slack/events", bot_events: ["app_mention", "member_joined_channel", "message.im"] },
      interactivity: { is_enabled: true, request_url: api + "/v1/slack/interactivity" },
      org_deploy_enabled: false, socket_mode_enabled: false, token_rotation_enabled: false,
    },
  };
  return { manifest, url: "https://api.slack.com/apps?new_app=1&manifest_json=" + encodeURIComponent(JSON.stringify(manifest)) };
}

/** Slack sends links, addresses and channels in its own marks and hides three letters. This gives back what the person typed. */
export const slackWords = (text: string) => text.replace(/<((?:https?|kampusone):[^|>\s]+)(?:\|[^>]*)?>/g, "$1").replace(/<(?:mailto|tel):([^|>\s]+)(?:\|[^>]*)?>/g, "$1").replace(/<#[A-Z0-9]+\|([^>]*)>/g, "#$1").replace(/<!(here|channel|everyone)(?:\|[^>]*)?>/g, "@$1")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
