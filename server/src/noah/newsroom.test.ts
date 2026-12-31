import { describe, expect, it } from "vitest";
import { drawingFor, rankPhotos } from "./news-picture";
import { copiedRun, faultOf, sameNews } from "./newsroom";
import { audienceOf, groupNamed, kindsOf, readersFor, roomsFor, schoolsIn, stateOf, titleOf } from "./places";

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
describe("groups of schools", () => {
  const every = [...schools, ...["Kwara State University, Ilorin, Kwara State", "Landmark University, Omu-Aran", "Covenant University, Ota", "Babcock University, Ilishan-Remo", "Bayero University, Kano", "Federal University of Technology, Akure", "Umar Musa Yar' Adua University, Katsina", "University of Maiduguri"].map((name) => ({ id: name, name }))], read = (headline: string, report = "", hint = "") => readersFor(headline, report, every, hint);
  it("knows who runs a school and what it teaches", () => {
    expect(["University of Benin", "Federal University of Technology, Akure", "Lagos State University, Ojo", "Umar Musa Yar' Adua University, Katsina", "Covenant University, Ota", "Nile University of Nigeria, Abuja"].map((name) => kindsOf(name).join())).toEqual(["FEDERAL", "FEDERAL,TECHNOLOGY", "STATE", "STATE", "PRIVATE", "PRIVATE"]);
  });
  it("puts a story with its group when no school is named", () => {
    expect(read("FG rolls out N50,000 grants for Kwara businesses", "The Federal Government has begun the grants.")).toMatchObject({ reach: "SCHOOLS", schools: ["Kwara State University, Ilorin, Kwara State", "Landmark University, Omu-Aran"], why: "It is about schools in Kwara State.", sure: true });
    expect(read("Private universities in Ogun raise their fees").schools).toEqual(["Covenant University, Ota", "Babcock University, Ilishan-Remo"]);
    expect(read("ASUU accuses FG over funds of federal universities").why).toBe("It is about federal universities.");
    expect(read("Edo State universities get new vice chancellors").schools.sort()).toEqual(["Ambrose Alli University, Ekpoma", "University of Benin"]);
    expect(read("Muhammadu Buhari University fixes its matriculation").schools).toEqual(["University of Maiduguri"]);
  });
  it("shows everybody what belongs to no school, and what touches every student", () => {
    for (const headline of ["Adegbuyi: From grassroots prospect to Sportsperson of The Year", "AI ambitions, harsh realities: Nigeria’s struggle to catch up"]) expect(read(headline), headline).toEqual({ reach: "EVERYONE", schools: [], why: "It names no school, so everybody sees it.", sure: false });
    expect(read("2027 UTME: Lagos leads states in registration race")).toMatchObject({ reach: "EVERYONE", sure: true });
    // A speech at a school is no news about that school.
    expect(read("Tinubu urges universities to turn research into economic solutions", "He spoke at the University of Benin.").reach).toBe("EVERYONE");
    expect(read("Lecturer wins N5m prize", "A lecturer of the University of Benin has won it.").schools).toEqual(["University of Benin"]);
    // What the model thinks counts only when the words say nothing, and it is never sure.
    expect(read("New hostel opens its doors", "", "UNIBEN")).toMatchObject({ schools: ["University of Benin"], sure: false });
  });
  it("reads a group that he names, and leaves the name of one school alone", () => {
    expect(["Edo State", "the South West", "private universities in Ogun State", "federal and state universities"].map((name) => groupNamed(name, every)?.name)).toEqual(["schools in Edo State", "schools in the south-west", "private universities in Ogun State", "federal universities and state universities"]);
    expect(["University of Benin", "Lagos State University", "Niger Delta University", "everyone"].map((name) => groupNamed(name, every))).toEqual([null, null, null, null]);
  });
  it("sends a group to the schools with people, a named school to itself, and no story to nobody", () => {
    const byId = new Map(every.map((school) => [school.id, school])), here = new Set(["University of Benin"]);
    expect(roomsFor({ reach: "SCHOOLS", schools: ["Ambrose Alli University, Ekpoma", "University of Benin"], why: "It is about schools in Edo State." }, byId, here)).toEqual({ everyone: false, campuses: ["University of Benin"], readers: "schools in Edo State (so far people from UNIBEN are here)", empty: false });
    expect(roomsFor({ reach: "SCHOOLS", schools: ["Bayero University, Kano"], why: "It is about schools in Kano State." }, byId, here)).toMatchObject({ everyone: true, readers: "everybody, because nobody from schools in Kano State has joined yet" });
    expect(roomsFor({ reach: "SCHOOLS", schools: ["University of Benin"], why: "It names University of Benin." }, byId, here)).toEqual({ everyone: false, campuses: ["University of Benin"], readers: "University of Benin", empty: false });
    expect(roomsFor({ reach: "SCHOOLS", schools: ["University of Ibadan"], why: "It names University of Ibadan." }, byId, here)).toEqual({ everyone: true, campuses: [], readers: "everybody, because nobody from University of Ibadan has joined yet", empty: false });
    // His own choice stays, and Noah says that nobody reads it there yet.
    for (const why of ["You chose the readers.", "He chose the readers."]) expect(roomsFor({ reach: "SCHOOLS", schools: ["University of Ibadan"], why }, byId, here)).toEqual({ everyone: false, campuses: ["University of Ibadan"], readers: "University of Ibadan", empty: true });
    expect(roomsFor({ reach: "SCHOOLS", schools: [], why: "The report does not say which school." }, byId, here)).toMatchObject({ everyone: true, readers: "everybody" });
  });
  it("knows one event from two papers, and two schools with the same trouble", () => {
    expect(sameNews("FG starts N50,000 grants for Kwara beneficiaries", "FG begins N50,000 grant distribution in Kwara", every)).toBe(true);
    expect(sameNews("FG rolls out N50,000 grants for Kwara businesses FG starts N50,000 grants for Kwara beneficiaries", "FG disburses N50,000 grants to Kwara traders", every)).toBe(true);
    expect(sameNews("UNIBEN students protest against school fees increment", "OAU students protest against school fees increment", every)).toBe(false);
    expect(sameNews("NELFUND opens loan portal for new students", "NELFUND warns students about fake loan agents", every)).toBe(false);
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
