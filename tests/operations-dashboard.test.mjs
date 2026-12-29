import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { count, fromLocalInput, kobo, localInput, money, naira, percent, plural, short, slug } from "../portal/components/desk/format.ts";
import { hrefOf, pathOf, roomOf, rooms, sections } from "../portal/components/desk/rooms.ts";

const desk = new URL("../portal/components/desk/", import.meta.url), text = (path) => readFileSync(new URL(path, desk), "utf8");
const ts = createRequire(new URL("../server/package.json", import.meta.url))("typescript");
/** Runs one dashboard file without a browser. Elements become plain objects. */
function load(path, mocks = {}) {
  const module = { exports: {} }, element = (type, props, key) => ({ type, props, key });
  const source = ts.transpileModule(text(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }, fileName: path }).outputText;
  runInNewContext(source, { module, exports: module.exports, URL, Intl, Map, Set, Number, String, Math, Date, require: (name) => name === "react/jsx-runtime" ? { jsx: element, jsxs: element, Fragment: "fragment" } : mocks[name] ?? {} });
  return module.exports;
}

test("every dashboard page has one address, a title, a known permission and a view", () => {
  const paths = sections.map((section) => section.path), views = text("page.tsx"), staff = readFileSync(new URL("../server/src/lib/admin-access.ts", import.meta.url), "utf8");
  assert.equal(new Set(paths).size, paths.length);
  for (const section of sections) {
    assert.ok(section.label && section.title, section.path);
    assert.ok(staff.includes(section.need), `${section.need} is not a staff permission`);
    const file = new RegExp(`"?${section.path.replace(/[/-]/g, "\\$&") || '""'}"?: lazy\\(\\(\\) => import\\("(\\./rooms/[a-z-]+)"\\)\\)`).exec(views)?.[1] ?? (section.path === "" ? /"": lazy\(\(\) => import\("(\.\/rooms\/[a-z-]+)"\)\)/.exec(views)?.[1] : undefined);
    assert.ok(file, `${section.path || "today"} has no view`);
    assert.ok(existsSync(new URL(`${file}.tsx`, desk)), file);
  }
  assert.equal(rooms.length, 7);
});
test("addresses work on the staff host and on /admin", () => {
  assert.equal(pathOf("/admin/finance/fees"), "finance/fees");
  assert.equal(pathOf("/admin/"), "");
  assert.equal(pathOf("/"), "");
  assert.equal(hrefOf(""), "/admin");
  assert.equal(roomOf("finance/fees").id, "money");
});
test("old addresses lead to pages that exist", () => {
  const config = readFileSync(new URL("../portal/next.config.ts", import.meta.url), "utf8"), moved = [...config.matchAll(/\["([a-z/:-]+)", "([a-z/?=:-]*)"\]/g)], known = new Set(sections.map((section) => section.path));
  assert.ok(moved.length > 40);
  for (const [, from, to] of moved) {
    assert.ok(known.has(to.split("?")[0]), `${from} leads to ${to}`);
    assert.ok(!known.has(from), `${from} is a page of its own`);
  }
});
test("links in alerts and notices from the server lead to pages that exist", () => {
  const known = new Set(sections.map((section) => hrefOf(section.path))), noah = readFileSync(new URL("../database/neon/migrations/20261228102000_noah_operations.sql", import.meta.url), "utf8");
  const links = [...noah.matchAll(/'(\/admin[a-z/-]*)'/g)].map(([, link]) => link);
  assert.ok(links.length > 5);
  for (const link of links) assert.ok(known.has(link), link);
});
test("money is typed in naira, stored in kobo and shown without surprises", () => {
  assert.equal(kobo("1,500"), 150000);
  assert.equal(kobo("0.1"), 10);
  assert.equal(kobo("19.99"), 1999);
  assert.equal(naira(150000), "1500");
  assert.equal(money(280050), "₦2,800.50");
  assert.equal(money(-5000), "-₦50");
  assert.equal(money("not a number"), "₦0");
  assert.equal(count(1234567), "1,234,567");
  assert.equal(percent(1, 3), "33%");
  assert.equal(percent(1, 0), "0%");
  assert.equal(plural(1, "school"), "1 school");
  assert.equal(plural(2, "campus", "campuses"), "2 campuses");
  assert.equal(short(12500), "12.5K");
});
test("typed times are Lagos times, whatever the computer is set to", () => {
  assert.equal(fromLocalInput("2026-12-31T23:30"), "2026-12-31T22:30:00.000Z");
  assert.equal(localInput("2026-12-31T22:30:00.000Z"), "2026-12-31T23:30");
  assert.equal(slug("University of Benin (UNIBEN)"), "university-of-benin-uniben");
});
test("articles are read as text: links and videos are checked and nothing runs", () => {
  const { blocksOf, videoOf, safeLink, plainText, headingsOf, RichText } = load("rich-text.tsx");
  assert.equal(videoOf("https://youtu.be/abcdefghijk").src, "https://www.youtube-nocookie.com/embed/abcdefghijk?rel=0");
  assert.equal(videoOf("https://evil.example/watch?v=abcdefghijk"), null);
  assert.equal(videoOf("javascript:alert(1)"), null);
  assert.equal(safeLink("javascript:alert(1)"), null);
  assert.equal(safeLink("//evil.example"), null);
  const source = "## One\n\n<script>alert(1)</script>\n\n[x](javascript:alert(1))\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n## One\n\n::video[Tour](https://youtu.be/abcdefghijk)\n\n> [!tip] Bring water";
  assert.deepEqual([...blocksOf(source).map((block) => block.kind)], ["head", "text", "text", "table", "head", "video", "quote"]);
  assert.deepEqual([...headingsOf(source).map((block) => block.id)], ["one", "one-2"]);
  assert.match(plainText(source), /Bring water/);
  const shown = JSON.stringify(RichText({ text: source }));
  assert.ok(!shown.includes("dangerouslySetInnerHTML") && !shown.includes('"href":"javascript'));
});
test("the price example on the fees page follows the server's rule", () => {
  const { fare } = load("rooms/fees.tsx", { react: { useMemo: (make) => make(), useState: (value) => [value, () => {}] } });
  const rule = { minimumKobo: 80000, maximumKobo: 200000, includedMetres: 500, perKilometreKobo: 30000, includedItems: 2, perExtraItemKobo: 5000, heavyGrams: 5000, perExtraKilogramKobo: 5000, roundToKobo: 5000, unknownMetres: 1500 };
  assert.equal(fare(rule, 200, 1), 80000);
  assert.equal(fare(rule, 1500, 4), 120000);
  assert.equal(fare(rule, 9000, 30), 200000);
});
