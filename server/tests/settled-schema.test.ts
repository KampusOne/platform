import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { settledNames } from "../src/lib/database";
import { settledQuestions } from "../src/lib/settled-schema";

describe("questions about the schema", () => {
  it("answers a question that production settled, however it is spaced", () => {
    expect(settledNames(sql`select to_regclass('public.user_blocks')   is not null
      as ready`)).toEqual(["ready"]);
    expect(settledNames(sql`select to_regclass('app_private.foreground_usage_samples')is not null foreground,to_regclass('public.direct_messages')is not null messages,to_regclass('app_private.email_recipients')is not null campaigns`)).toEqual(["foreground", "messages", "campaigns"]);
  });
  it("leaves everything else to the database", () => {
    expect(settledNames(sql`select to_regclass('public.not_there_yet') is not null as ready`)).toBeUndefined();
    expect(settledNames(sql`select to_regclass(${"public.user_blocks"}) is not null as ready`)).toBeUndefined();
    expect(settledNames(sql`select 1`)).toBeUndefined();
    expect(settledNames("constructor")).toBeUndefined();
    expect(settledNames(sql`constructor`)).toBeUndefined();
  });
  it("keeps no question that the source no longer asks", () => {
    expect(Object.keys(settledQuestions).length).toBeGreaterThan(40);
    expect(execFileSync(process.execPath, [fileURLToPath(new URL("../scripts/settled-schema.mjs", import.meta.url)), "check"], { encoding: "utf8" })).toContain("settled questions");
  });
});
