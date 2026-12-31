import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
const ts = createRequire(new URL('../server/package.json', import.meta.url))('typescript');
const source = ts.transpileModule(readFileSync(new URL('../mobile/src/lib/year.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const box = { exports: {} };
runInNewContext(source, { exports: box.exports, module: box, require: () => ({ api: async () => ({}) }), Date, Math, Number, String, JSON });
const { yearPages, yearSeason, clockHour } = box.exports;
const empty = { year: 2026, activeDays: 1, longestRun: { days: 1, from: '2026-12-20', to: '2026-12-20' }, minutes: 4, busiestHour: null, busiestMonth: null, posts: 0, viewers: 0, campusViewers: 0, likesReceived: 0, commentsReceived: 0, bestPost: null, postsSeen: 0, favourite: null, questions: 0, quizzes: 0, audioLessons: 0, topics: [], lessonsWatched: 0, newFollowers: 0, orders: 0, foundPadi: false, joined: null };

test('Today offers the summary from 15 December until the end of January, on the Nigerian clock', () => {
  assert.equal(yearSeason(Date.UTC(2026, 11, 14, 22, 59)), null);
  assert.equal(yearSeason(Date.UTC(2026, 11, 14, 23, 0)), 2026);
  assert.equal(yearSeason(Date.UTC(2026, 11, 31, 22, 59)), 2026);
  assert.equal(yearSeason(Date.UTC(2026, 11, 31, 23, 0)), 2026);
  assert.equal(yearSeason(Date.UTC(2027, 0, 31, 22, 59)), 2026);
  assert.equal(yearSeason(Date.UTC(2027, 0, 31, 23, 0)), null);
});
test('a quiet year has no page with a zero on it', () => {
  const pages = yearPages({ year: 2026, open: true, off: false, summary: empty, title: 'Just getting started', why: 'Next year is yours.' }, 'Ada');
  assert.deepEqual([...pages.map(page => page.key)], ['start', 'title', 'card']);
  assert.ok(pages.every(page => page.figure !== '0'));
  assert.equal(yearPages({ year: 2026, open: true, off: true, summary: null }, 'Ada').length, 0);
});
test('a busy year tells its numbers in plain words', () => {
  const pages = yearPages({ year: 2026, open: true, off: false, title: 'Iron streak', why: 'x', summary: { ...empty, activeDays: 82, longestRun: { days: 44, from: '2026-11-16', to: '2026-12-29' }, minutes: 687, busiestHour: 21, busiestMonth: 12, posts: 1, viewers: 1, campusViewers: 229, likesReceived: 1, bestPost: { id: 'x', title: 'Lost ID card', likes: 1, views: 1 }, questions: 1, quizzes: 1, topics: [{ name: 'Chemistry', questions: 41 }], postsSeen: 88, favourite: { id: 'y', name: 'Ifeanyi', username: null, photo: null, times: 6 }, foundPadi: true, newFollowers: 2 } }, '');
  const say = key => { const page = pages.find(item => item.key === key); return [page.before, page.figure, page.after, page.quote, page.note].filter(Boolean).join(' '); };
  assert.equal(say('start'), 'This was 2026 on KampusOne');
  assert.equal(say('days'), 'You were here on 82 days Your longest run was 44 days, from 16 November to 29 December.');
  assert.equal(say('time'), 'You spent 11 hours in the app Mostly around 9 PM. December was your busiest month.');
  assert.equal(say('kira'), 'You asked Kira 1 question 1 quiz');
  assert.equal(pages.find(item => item.key === 'kira').bars, undefined);
  assert.equal(say('posts'), 'You posted 1 time, and 1 person saw it Lost ID card 1 like came back.');
  assert.equal(say('favourite'), 'You kept coming back to You liked or answered 6 of their posts.');
  assert.equal(say('more'), 'You also gained 2 followers and found your Padi.');
  assert.equal(pages.at(-1).card, true);
  assert.deepEqual([0, 9, 12, 23].map(hour => clockHour(hour)), ['12 AM', '9 AM', '12 PM', '11 PM']);
});
test('the recap stays retired in the app while the account preference remains available', () => {
  assert.doesNotMatch(readFileSync(new URL('../mobile/app/settings.tsx', import.meta.url), 'utf8'), /<YearSetting \/>/);
  assert.match(readFileSync(new URL('../server/src/routes/account.ts', import.meta.url), 'utf8'), /put\("\/year"/);
});
