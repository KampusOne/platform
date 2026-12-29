import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { database, firstRow } from "../lib/database";
import { seal, unseal } from "../lib/sealed";
import type { SlackState } from "./slack-check";

const PURPOSE = "noah-connections";
export const alertKinds = ["PAYMENT", "SUBSCRIPTION", "SIGNUP", "REPORT", "CONTENT", "APPLICATION", "SUPPORT", "PAYOUT", "SYSTEM", "DIGEST", "STAFF", "SECURITY", "NEWS"] as const;
export type AlertKind = (typeof alertKinds)[number];
type Row = {
  enabled: boolean; slack_team_id: string | null; slack_team_name: string | null; slack_bot_user_id: string | null; slack_channel_id: string | null; slack_channel_name: string | null;
  slack_token_cipher: string | null; slack_signing_cipher: string | null; model_url: string | null; model_name: string | null; model_key_cipher: string | null; slack_alerts: AlertKind[]; slack_state?: SlackState; updated_at: string;
};
export type NoahSettings = {
  enabled: boolean; team: { id: string; name: string } | null; botUser: string | null; channel: { id: string; name: string } | null;
  token: string | null; signing: string | null; model: { url: string; name: string; key: string | null } | null; alerts: AlertKind[]; slackState: SlackState; updatedAt: string | null;
};

export async function noahSettings(env: Bindings): Promise<NoahSettings> {
  const row = firstRow(await database(env).execute<Row>(sql`select * from app_private.noah_settings where singleton`));
  const [token, signing, key] = await Promise.all([row?.slack_token_cipher, row?.slack_signing_cipher, row?.model_key_cipher].map((value) => unseal(env, PURPOSE, value ?? null)));
  return {
    enabled: row?.enabled ?? false, team: row?.slack_team_id ? { id: row.slack_team_id, name: row.slack_team_name ?? "Slack" } : null, botUser: row?.slack_bot_user_id ?? null,
    channel: row?.slack_channel_id ? { id: row.slack_channel_id, name: row.slack_channel_name ?? "alerts" } : null, token: token ?? null, signing: signing ?? null,
    model: row?.model_url && row.model_name ? { url: row.model_url, name: row.model_name, key: key ?? null } : null, alerts: row?.slack_alerts ?? [], slackState: row?.slack_state ?? {}, updatedAt: row?.updated_at ?? null,
  };
}

/** Safe for a staff screen: it says what is connected and never returns a key. */
export const publicNoahSettings = (settings: NoahSettings) => ({
  enabled: settings.enabled, updatedAt: settings.updatedAt, alerts: settings.alerts,
  slack: settings.token && settings.signing ? { connected: true, team: settings.team?.name ?? "Slack", channel: settings.channel, state: settings.slackState } : { connected: false, team: null, channel: null, incomplete: Boolean(settings.team) },
  privateModel: settings.model ? { url: settings.model.url, name: settings.model.name, hasKey: Boolean(settings.model.key) } : null,
});

export async function saveSlack(env: Bindings, actor: string, value: { token: string; signing: string; team: { id: string; name: string }; botUser: string }) {
  const [token, signing] = await Promise.all([seal(env, PURPOSE, value.token), seal(env, PURPOSE, value.signing)]);
  await database(env).execute(sql`update app_private.noah_settings set slack_token_cipher=${token},slack_signing_cipher=${signing},slack_team_id=${value.team.id},slack_team_name=${value.team.name.slice(0, 80)},
    slack_bot_user_id=${value.botUser},slack_state='{}'::jsonb,alerts_since=now(),updated_by=${actor}::uuid,updated_at=now() where singleton`);
}
export async function removeSlack(env: Bindings, actor: string) {
  await database(env).execute(sql`with cleared as (update app_private.noah_settings set slack_token_cipher=null,slack_signing_cipher=null,slack_team_id=null,slack_team_name=null,slack_bot_user_id=null,slack_channel_id=null,slack_channel_name=null,slack_state='{}'::jsonb,
    updated_by=${actor}::uuid,updated_at=now() where singleton returning 1) delete from app_private.noah_slack_people`);
}
export async function saveChannel(env: Bindings, channel: { id: string; name: string } | null) {
  await database(env).execute(sql`update app_private.noah_settings set slack_channel_id=${channel?.id ?? null},slack_channel_name=${channel?.name?.slice(0, 80) ?? null},updated_at=now() where singleton`);
}
export async function saveNoah(env: Bindings, actor: string, value: { enabled: boolean; alerts: AlertKind[] }) {
  await database(env).execute(sql`update app_private.noah_settings set enabled=${value.enabled},slack_alerts=${sql.param(value.alerts)}::text[],updated_by=${actor}::uuid,updated_at=now() where singleton`);
}
export async function saveModel(env: Bindings, actor: string, value: { url: string; name: string; key: string | null } | null) {
  await database(env).execute(sql`update app_private.noah_settings set model_url=${value?.url ?? null},model_name=${value?.name ?? null},model_key_cipher=${value?.key ? await seal(env, PURPOSE, value.key) : null},updated_by=${actor}::uuid,updated_at=now() where singleton`);
}
