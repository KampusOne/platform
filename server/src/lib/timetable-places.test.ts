import { describe, expect, it } from "vitest";
import { linesAround, type GreyImage, type WordBox } from "../../../packages/contracts/src/ruled-lines";
import { copy, page, places, truth } from "../../tests/helpers/timetable-page";
import { boxesOf, weekOf, withMeasuredHours } from "./timetable-copy";
import { climbOf, placedBoxes, placesPrompt, placeWeek, readPlaces } from "./timetable-places";

const said = (classes: { dayOfWeek: number; startsAt: string; endsAt: string; courseCode: string; venue: string }[]) => classes.map((item) => `${item.dayOfWeek} ${item.startsAt}-${item.endsAt} ${item.courseCode} ${item.venue}`).sort();
function read(image: GreyImage | null, table = copy, spots = places) {
  const measured = image && { width: image.width, height: image.height, lines: linesAround(image, spots.map((spot) => spot.box), climbOf(spots)) }, found = placeWeek(spots, measured), copied = boxesOf(table);
  return withMeasuredHours(weekOf(copied), found && weekOf({ boxes: placedBoxes(found, copied.boxes), known: copied.known }));
}

describe("the hours of a timetable, measured on the page", () => {
  it("knows from the printed lines where every joined box begins and ends", () => {
    const only = said(weekOf(boxesOf(copy)).classes); expect(truth.filter((item) => only.includes(item))).toHaveLength(2);
    const both = read(page()); expect(said(both.classes)).toEqual([...truth].sort()); expect(both).toMatchObject({ sure: true, warnings: [] });
    // The places alone are enough when the copy failed.
    expect(said(read(page(), "").classes)).toEqual([...truth].sort());
  });
  it("still reads the page when the model's boxes are a little off", () => {
    let seed = 3; const off = () => { seed = seed * 16807 % 2147483647; return Math.round(seed / 2147483647 * 10 - 5); };
    for (let turn = 0; turn < 6; turn++) { const shaken = places.map(({ text, box }) => ({ text, box: box.map((side) => side + off()) as WordBox })); expect(said(read(page(), copy, shaken).classes)).toEqual([...truth].sort()); }
  }, 30_000);
  it("says that it is not sure when no lines are printed or the picture service is away", () => {
    for (const image of [page(false), null]) { const both = read(image); expect(both.sure).toBe(false); expect(both.classes).toHaveLength(14); expect(both.warnings[0]).toMatch(/^Look at these again: /); expect(truth.filter((item) => said(both.classes).includes(item)).length).toBeGreaterThanOrEqual(11); }
  });
  it("leaves a page alone that is no week", () => {
    expect(placeWeek([], null)).toBeNull(); expect(placeWeek(places.filter((place) => !/^\d/.test(place.text)), null)).toBeNull(); expect(climbOf([])).toBe(0);
  });
  it("takes every whole entry of an answer, also of one that was cut off", () => {
    expect(readPlaces('```json\n[\n  {"box_2d": [105, 46, 126, 95], "label": "TIME"},\n  {"label": "GET 205\\n\\"ENG\\" AUD", "box_2d": [1,2,3.5,4]},\n  {"box_2d": [9, 9, 9, 9], "label": "flat"}, {"box_2d": [1, 2, 3, 4000], "label": "far"}, {"box_2d": [300, 46, 3'))
      .toEqual([{ text: "TIME", box: [105, 46, 126, 95] }, { text: 'GET 205 "ENG" AUD', box: [1, 2, 3.5, 4] }]);
    expect(readPlaces("I cannot see a timetable.")).toEqual([]);
    expect(placesPrompt()).not.toMatch(/not for/); expect(placesPrompt("200")).toMatch(/not for 200 level/);
  });
});
