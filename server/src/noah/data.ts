import type { Bindings } from "../types";
import { sqlClient } from "../lib/database";

/** What Noah is told about the data he may read. The views themselves leave out everything private. */
export const dataGuide = `One PostgreSQL SELECT over these tables. Times are in Nigerian time and money is in naira.
people(id,name,username,school,faculty,department,level,joined_at,last_seen_at,email_confirmed,status,verified_badge,sells_as[],is_staff,age,followers,following,streak_days,longest_streak_days,kira_plan) status is ACTIVE, SUSPENDED, BANNED or DELETED
schools(id,name,slug,people,sellers,posts)
sales(paid_at,type,school,buyer_id,buyer,seller_id,seller,item,total_naira,platform_keeps_naira,delivery_naira,reference) every payment that went through; type is STORE, COLLECTION, KIRA, MATERIAL or TUTORIAL
orders(id,placed_at,completed_at,status,school,buyer_id,buyer,seller_id,seller,items,total_naira,delivery_naira,delivery_type)
products(id,name,category,seller,seller_id,school,price_naira,stock,status,created_at,sold)
wallets(person_id,person,school,wallet,balance_naira) what sellers, tutors and riders hold; _AVAILABLE can be withdrawn, _PENDING cannot yet
payouts(id,seller,seller_id,school,amount_naira,status,requested_at,reviewed_at,paid_at)
posts(id,title,category,text,author_id,author,school,status,posted_at,likes,comments,reposts,views)
stories(id,author,author_id,school,kind,created_at,removed,views)
events(id,title,host,host_id,school,venue,starts_at,created_at,removed,likes)
communities(id,name,kind,school,private,created_at,owner,members)
tutorials(id,title,course_code,type,tutor,tutor_id,school,price_naira,status,created_at,removed,views,likes)
kira_requests(asked_at,person_id,person,school,mode,status,provider,failure,rating) and kira_plans(person_id,person,school,tier,status,ends_at,will_not_renew)
support(id,person_id,person,school,category,subject,first_message,status,waiting_for,opened_at,first_reply_at,last_message_at,resolved_at)
app_use(day,person_id,person,school,platform,screen,seconds) and taps(at,person_id,school,event,screen,feature,action,component,platform,percent_scrolled,error_code)
website_visits(at,path,source,campaign,country,device,visitor)
staff_actions(at,person,person_id,action,target,target_id,school,outcome,reason)
content_checks(found_at,kind,title,problem,severity,state,reason,author,author_id,school,decided_at) and kira_strikes(at,person_id,person,school,kind,excerpt,cleared)`;

const functions = new Set(("abs age array_agg array_length array_position array_to_string avg bool_and bool_or btrim cardinality ceil char_length coalesce concat concat_ws corr count cume_dist date date_bin date_part date_trunc decode dense_rank exists extract first_value floor format generate_series greatest in initcap jsonb_agg jsonb_build_object jsonb_object_agg json_agg json_build_object lag last_value lead least left length ln log lower lpad ltrim make_date make_interval max min mod now ntile nullif numeric over partition percent_rank percentile_cont percentile_disc position power rank regexp_count regexp_match regexp_replace repeat replace reverse right round row_number rpad rtrim sign split_part sqrt stddev string_agg string_to_array strpos substr substring sum to_char to_date to_number to_timestamp trim trunc unnest upper variance width_bucket within filter as and or not on from join where select values any all some array interval then else when by using lateral with having between like ilike is distinct union except intersect limit offset cast row decimal varchar char timestamp time bit").split(" "));
/** Everything inside quotes is text, not a command, so it is blanked before the words are checked. */
const bare = (query: string) => query.replace(/'(?:[^']|'')*'/g, "''").replace(/"[^"]*"/g, '"x"');

/** One question, one SELECT. The database role and a read-only transaction are the real limits; this gives a clear answer first. */
export function checkQuery(input: string): string {
  const query = input.trim().replace(/;\s*$/, ""), words = bare(query);
  if (query.length < 8 || query.length > 4000) throw new Error("Send one SELECT of up to 4,000 characters.");
  if (!/^(?:select|with)\b/i.test(words)) throw new Error("Only a SELECT is possible here.");
  if (/;|--|\/\*|\\|\$\d*\w*\$|\bE''|\bU&/i.test(words)) throw new Error("Send one plain SELECT without comments, semicolons or escaped text.");
  if (/\bpg_\w+|\binformation_schema\b|\bset_config\b|\bcurrent_setting\b|\bapp_private\b|\bpublic\s*\./i.test(words)) throw new Error("Only the listed tables can be read.");
  for (const match of words.matchAll(/([a-z_][a-z0-9_]*)\s*\(/gi)) if (!functions.has(match[1]!.toLowerCase()) && !new RegExp("(?:\\bwith\\b|,)\\s*(?:recursive\\s+)?" + match[1] + "\\s*\\([a-z0-9_,\\s]*\\)\\s+as\\s*(?:(?:not\\s+)?materialized\\s*)?\\(", "i").test(words)) throw new Error("The function " + match[1] + " is not available. Use plain SQL functions such as count, sum, avg, date_trunc and to_char.");
  return query;
}

const ROWS = 60;
const short = (value: unknown): unknown => (typeof value === "string" ? (value.length > 280 ? value.slice(0, 279) + "…" : value) : value);
export async function readData(env: Bindings, input: string) {
  const query = checkQuery(input), client = sqlClient(env);
  try {
    const results = await client.transaction([
      client.query("set local role noah_reader"), client.query("set local timezone='Africa/Lagos'"), client.query("set local search_path=noah_data"), client.query("set local statement_timeout='6s'"),
      client.query("select row_to_json(answer)::jsonb as line from (" + query + ") answer limit " + (ROWS + 1)),
    ], { readOnly: true });
    const rows = (results[4] as { line: Record<string, unknown> }[]).map(({ line }) => Object.fromEntries(Object.entries(line).map(([key, value]) => [key, short(value)])));
    return { rows: rows.slice(0, ROWS), ...(rows.length > ROWS ? { note: "Only the first " + ROWS + " rows are shown. Group or count to see all of it." } : {}) };
  } catch (error) {
    // The database's own words help to correct the query. They name columns, never data.
    const message = error instanceof Error ? error.message : "The query failed.";
    if (/timeout|canceling statement/i.test(message)) throw new Error("That took too long. Narrow the dates or count instead of listing.");
    throw new Error(message.slice(0, 240));
  }
}
