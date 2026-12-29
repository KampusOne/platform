// Production answers the same questions about its schema on every cold start ("is this table here?"). This script
// collects them, prints one statement that asks them all, and writes the ones that were answered with yes to
// server/src/lib/settled-schema.ts, so that the Worker no longer has to ask.
//   node server/scripts/settled-schema.mjs sql            prints the statement for the database owner
//   node server/scripts/settled-schema.mjs write <file>   takes its result: [{"n":1,"answer":{"ready":true}}, …]
//   node server/scripts/settled-schema.mjs check          fails when a kept question is no longer in the source
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const ts = createRequire(new URL("../package.json", import.meta.url))("typescript");
const source = fileURLToPath(new URL("../src/", import.meta.url)), target = join(source, "lib/settled-schema.ts");
const files = (dir) => readdirSync(dir).flatMap((name) => { const path = join(dir, name); return statSync(path).isDirectory() ? files(path) : /(?<!\.test)\.ts$/.test(name) && path !== target ? [path] : []; });
export const plain = (text) => text.replace(/\s+/g, " ").trim();
const asks = /to_regclass\(|to_regprocedure\(|information_schema\./;
/** Only statements that ask nothing else: no value from outside and no other table. */
export function questions() {
  const found = new Set();
  for (const file of files(source)) {
    const visit = (node) => {
      if (ts.isTaggedTemplateExpression(node) && node.tag.getText() === "sql" && ts.isNoSubstitutionTemplateLiteral(node.template)) {
        const text = plain(node.template.text);
        if (/^select /i.test(text) && asks.test(text) && !/\bfrom (?!information_schema\.columns\b)/i.test(text) && !/\binsert |\bupdate |\bdelete /i.test(text)) found.add(text);
      }
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true));
  }
  return [...found].sort();
}
const [mode, file] = process.argv.slice(2), list = questions();
if (mode === "sql") console.log(list.map((text, i) => `select ${i} n,row_to_json(x) answer from (${text}) x`).join("\nunion all "));
if (mode === "write") {
  const answers = JSON.parse(readFileSync(file, "utf8")), kept = {};
  for (const { n, answer } of answers) { const value = typeof answer === "string" ? JSON.parse(answer) : answer; if (Object.values(value).every((x) => x === true)) kept[list[n]] = Object.keys(value); }
  writeFileSync(target, `// Written by server/scripts/settled-schema.mjs from the answers of the production database on ${new Date().toISOString().slice(0, 10)}. Do not edit.
/** Questions about the schema that production answered with yes, and the names in the answer. Tables and functions are only ever added, so the answer stays. */
export const settledQuestions: Record<string, string[]> = ${JSON.stringify(Object.fromEntries(Object.entries(kept).sort()), null, 2)};
`);
  console.log(`${Object.keys(kept).length} of ${list.length} questions are settled.`);
  for (const text of list) if (!kept[text]) console.log("still asked: " + text.slice(0, 160));
}
if (mode === "check") {
  const kept = [...readFileSync(target, "utf8").matchAll(/^  ("(?:[^"\\]|\\.)*"): \[/gm)].map((found) => JSON.parse(found[1])), gone = kept.filter((text) => !list.includes(text));
  if (gone.length) { console.error("These settled questions are no longer asked:\n" + gone.join("\n")); process.exit(1); }
  console.log(`${kept.length} settled questions, ${list.length - kept.length} others.`);
}
