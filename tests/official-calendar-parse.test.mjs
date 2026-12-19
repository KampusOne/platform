import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OFFICIAL_CALENDAR_OCR_FIXTURE,
  calendarItemIssues,
  draftReadiness,
  normalizeDraftItems,
  officialCountdown,
  parseOfficialCalendarText,
  publishedItems,
} from '../server/src/lib/official-calendar-parse.ts';

// Text exactly as PDF.js extracts scripts/fixtures/synthetic-academic-calendar.pdf,
// including the wraps that split dates across lines.
const syntheticPdfText = `[Page 1]
ACADEMIC CALENDAR 2026/2027 - FIRST SEMESTER. Registration: 2026-10-19 to 2026-10-30. Lectures: 2026
-11-02 to 2026-12-18. Holiday: 2026-12-21 to 2027-01-01. Examinations: 2027-01-11 to 2027-01-22.
[Page 2]
ACADEMIC CALENDAR 2026/2027 - SECOND SEMESTER. Registration: 2027-02-01 to 2027-02-12. Lectures: 202
7-02-15 to 2027-04-23. Revision: 2027-04-26 to 2027-04-30. Examinations: 2027-05-03 to 2027-05-14.`;

test('reads PDF text rows, repairs wrapped dates and keeps semester context', () => {
  const items = parseOfficialCalendarText(syntheticPdfText);
  assert.deepEqual(items.map((i) => [i.title, i.startsOn, i.endsOn, i.semester, i.flags.length]), [
    ['Registration', '2026-10-19', '2026-10-30', 'First semester', 0],
    ['Lectures', '2026-11-02', '2026-12-18', 'First semester', 0],
    ['Holiday', '2026-12-21', '2027-01-01', 'First semester', 0],
    ['Examinations', '2027-01-11', '2027-01-22', 'First semester', 0],
    ['Registration', '2027-02-01', '2027-02-12', 'Second semester', 0],
    ['Lectures', '2027-02-15', '2027-04-23', 'Second semester', 0],
    ['Revision', '2027-04-26', '2027-04-30', 'Second semester', 0],
    ['Examinations', '2027-05-03', '2027-05-14', 'Second semester', 0],
  ]);
  assert.equal(draftReadiness(items).ready, true);
});

test('flags missing, ambiguous and yearless dates instead of guessing', () => {
  const items = parseOfficialCalendarText(OFFICIAL_CALENDAR_OCR_FIXTURE);
  const byTitle = Object.fromEntries(items.map((i) => [i.title, i]));
  assert.equal(byTitle['Resumption of Staff'].startsOn, '2027-01-04');
  assert.deepEqual(byTitle['Resumption of Staff'].flags, []);
  // Shared range: "11th – 22nd January, 2027"
  assert.equal(byTitle['Registration of Students'].startsOn, '2027-01-11');
  assert.equal(byTitle['Registration of Students'].endsOn, '2027-01-22');
  assert.equal(byTitle['Lectures begin'].startsOn, '2027-01-25');
  assert.equal(byTitle['First Semester Examinations'].startsOn, '2027-05-03');
  assert.equal(byTitle['First Semester Examinations'].endsOn, '2027-05-21');
  assert.equal(byTitle['First Semester Examinations'].category, 'EXAMINATIONS');
  // TBA is never filled in.
  assert.equal(byTitle['Matriculation Ceremony'].startsOn, null);
  assert.deepEqual(byTitle['Matriculation Ceremony'].flags, ['MISSING_DATE']);
  // 05/03/2027 could be 5 March or 3 May.
  assert.equal(byTitle['Mid-semester break'].startsOn, null);
  assert.deepEqual(byTitle['Mid-semester break'].flags, ['AMBIGUOUS_DATE']);
  // "Friday 1st October" has no year in the row.
  assert.equal(byTitle['End of Session Vacation'].startsOn, null);
  assert.deepEqual(byTitle['End of Session Vacation'].flags, ['MISSING_YEAR']);
  assert.equal(byTitle['Second Semester Lectures begin'].semester, 'Second semester');
  const readiness = draftReadiness(items);
  assert.equal(readiness.ready, false);
  assert.equal(readiness.flagged, 3);
});

test('flags a printed weekday that disagrees with the date', () => {
  const [item] = parseOfficialCalendarText('Convocation Tuesday 4th January 2027');
  assert.equal(item.startsOn, '2027-01-04');
  assert.deepEqual(item.flags, ['WEEKDAY_MISMATCH']);
  assert.deepEqual(calendarItemIssues(item), ['Confirm the flagged row against the source']);
  assert.deepEqual(calendarItemIssues({ ...item, reviewed: true }), []);
});

test('flags impossible dates and reversed ranges', () => {
  const [bad, reversed] = parseOfficialCalendarText('Senate meeting 31st February 2027\nRegistration 20/01/2027 - 13/01/2027');
  assert.deepEqual(bad.flags, ['INVALID_DATE']);
  assert.equal(reversed.startsOn, '2027-01-20');
  assert.ok(reversed.flags.includes('RANGE_ORDER'));
});

test('excluded rows never block and edited rows are validated', () => {
  const items = normalizeDraftItems([
    { key: 'r1', title: 'Registration', startsOn: '2027-01-11', endsOn: '2027-01-22', category: 'REGISTRATION', flags: [] },
    { key: 'r2', title: 'Matriculation', startsOn: null, endsOn: null, flags: ['MISSING_DATE'], excluded: true },
  ]);
  assert.equal(draftReadiness(items).ready, true);
  assert.throws(() => normalizeDraftItems([{ key: 'x', title: 'Bad', startsOn: '2027-02-30' }]), /invalid date/);
  assert.throws(() => normalizeDraftItems([{ key: 'x' }, { key: 'x' }]), /repeats/);
  assert.deepEqual(publishedItems(items).map((i) => i.key), ['r1']);
});

test('the countdown depends only on the published calendar and the day', () => {
  const items = publishedItems(parseOfficialCalendarText(syntheticPdfText));
  const countdown = officialCountdown(items, '2026-12-18');
  assert.equal(countdown.ongoing.title, 'Lectures');
  assert.equal(countdown.next.title, 'Holiday');
  assert.equal(countdown.daysUntilNext, 3);
});
