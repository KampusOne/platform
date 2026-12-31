import { expect, it } from "vitest";
import { ourName } from "./our-name";

it("writes the name of the app as one word with a K, however a model bends it", () => {
  for (const wrong of ["Campus One", "CampusOne", "Kampus One", "Kampus-One", "KampenOne", "Kampen One", "KampuOne", "Kampusone", "CAMPUS ONE"]) expect(ourName(`Welcome to ${wrong}! ${wrong} is yours.`), wrong).toBe("Welcome to KampusOne! KampusOne is yours.");
});
it("leaves addresses, handles and ordinary words alone", () => {
  for (const right of ["https://kampusone.app/s/post/1", "Kampusone.app", "@kampusone_newsletter", "hello@kampusone.app", "On campus one student was hurt", "Camp One opens in Kubwa", "KampusOne"]) expect(ourName(right), right).toBe(right);
});
