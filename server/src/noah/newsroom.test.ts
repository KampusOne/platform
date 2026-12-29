import { describe, expect, it } from "vitest";
import { drawingFor, rankPhotos } from "./news-picture";
import { copiedRun, faultOf } from "./newsroom";
import { audienceOf, schoolsIn, stateOf, titleOf } from "./places";

const names = ["University of Benin", "University of Lagos", "Lagos State University, Ojo", "Lagos State University of Education, Ijanikin", "Lagos State University of Science and Technology, Ikorodu", "Ambrose Alli University, Ekpoma", "Obafemi Awolowo University, Ile-Ife", "University of Ibadan", "University of Nigeria, Nsukka", "Nile University of Nigeria, Abuja", "Federal University, Oye-Ekiti, Ekiti State", "Federal University, Lafia, Nasarawa State", "Niger Delta University, Yenagoa", "Bayero University, Kano"];
const schools = names.map((name) => ({ id: name, name })), who = (text: string) => audienceOf(text, schools);

describe("who a story is for", () => {
  it("reads full names and short names", () => {
    expect(who("UNIBEN students protest")?.schools).toEqual(["University of Benin"]);
    expect(who("AAU, LASU and Unilag lecturers join the strike")?.schools.sort()).toEqual(["Ambrose Alli University, Ekpoma", "Lagos State University, Ojo", "University of Lagos"]);
    expect(schoolsIn("The Federal University Oye-Ekiti opens a hostel", schools)).toEqual(["Federal University, Oye-Ekiti, Ekiti State"]);
  });
  it("takes the longest name and never a part of it", () => {
    expect(schoolsIn("Lagos State University of Education matriculates 2,000", schools)).toEqual(["Lagos State University of Education, Ijanikin"]);
    expect(schoolsIn("Nile University of Nigeria opens a lab", schools)).toEqual(["Nile University of Nigeria, Abuja"]);
  });
  it("knows regions, states and the whole country", () => {
    expect(who("Universities in Western Nigeria get new funding")?.schools).toContain("University of Ibadan");
    expect(who("Universities in Western Nigeria get new funding")?.schools).not.toContain("University of Benin");
    expect(who("Students in Edo State receive bursary")?.schools.sort()).toEqual(["Ambrose Alli University, Ekpoma", "University of Benin"]);
    expect(who("Nigerian universities to resume in January")).toMatchObject({ reach: "EVERYONE", schools: [] });
  });
  it("does not guess", () => {
    expect(who("Man arrested in Benin")).toBeNull();
    expect(who("The UI of the new app")).toBeNull();
    expect(who("Governor visits a market in Kano")).toBeNull();
  });
  it("puts every school in the right place", () => {
    expect(stateOf("Niger Delta University, Yenagoa")).toBe("Bayelsa");
    expect(stateOf("Nile University of Nigeria, Abuja")).toBe("FCT");
    expect(titleOf({ id: "x", name: "Federal University, Lafia, Nasarawa State" })).toBe("Federal University, Lafia");
  });
});
describe("what may go out", () => {
  const report = "The management of the University of Benin on Monday announced that examinations will now begin on 19 January 2027 instead of 11 January.";
  it("refuses numbers that are not in the report", () => { expect(faultOf({ headline: "UNIBEN moves its exams", body: "The exams of 45,000 students start on 19 January 2027, says the school." }, report)).toContain("45000"); });
  it("refuses copied sentences", () => {
    expect(copiedRun("examinations will now begin on 19 January 2027 instead of 11 January", report)).toBe(12);
    expect(faultOf({ headline: "UNIBEN moves its exams", body: "Good to know: examinations will now begin on 19 January 2027 instead of 11 January." }, report)).toContain("copied");
  });
  it("lets a true story in new words pass", () => { expect(faultOf({ headline: "UNIBEN moves its exams to 19 January", body: "Your first paper comes later than planned. It is on 19 January 2027, not on 11 January." }, report)).toBeNull(); });
});
describe("pictures", () => {
  const page = (title: string, licence = "CC BY-SA 4.0", more = {}) => ({ title: "File:" + title + ".jpg", imageinfo: [{ thumburl: "https://thumb.wikimedia.org/" + encodeURIComponent(title) + ".jpg?utm=1", width: 4000, height: 2600, mime: "image/jpeg", descriptionurl: "https://commons.wikimedia.org/wiki/File:X.jpg", extmetadata: { LicenseShortName: { value: licence }, Artist: { value: "<a>Ada</a>" } }, ...more }] });
  it("takes the main gate, names the photographer and leaves out what may not be used", () => {
    const found = rankPhotos([page("St. Albert Catholic Church main gate, University of Benin"), page("University of Benin library"), page("University of Benin Main Gate, Edo State"), page("University of Benin gate", "Fair use"), page("University of Lagos gate")], { id: "b", name: "University of Benin" });
    expect(found.map((photo) => photo.title)).toEqual(["University of Benin Main Gate, Edo State", "University of Benin library"]);
    expect(found[0]).toMatchObject({ credit: "Photo: Ada, CC BY-SA 4.0, Wikimedia Commons", url: "https://thumb.wikimedia.org/University%20of%20Benin%20Main%20Gate%2C%20Edo%20State.jpg" });
  });
  it("finds a scene that fits", () => {
    expect(drawingFor("ASUU gives the government two weeks before a strike")).toBe("protest");
    expect(drawingFor("NELFUND opens student loans")).toBe("money");
    expect(drawingFor("Court orders university to pay")).toBe("court");
    expect(drawingFor("Something else")).toBe("news");
  });
});
