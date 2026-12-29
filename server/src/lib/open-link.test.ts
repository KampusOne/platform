import { expect, it } from "vitest";
import { linksIn, readLink } from "./open-link";

const id = "0b9f3c1e-1a2b-4c3d-8e4f-5a6b7c8d9e0f";
it("reads the links the app shares", () => {
  expect(readLink(`https://kampusone.app/s/post/${id}`)).toEqual({ type: "content", kind: "POST", id });
  expect(readLink(`https://links.kampusone.app/s/circle/${id}/`)).toEqual({ type: "group", kind: "CIRCLE", id });
  expect(readLink(`kampusone://s/product/${id}`)).toEqual({ type: "content", kind: "PRODUCT", id });
  expect(readLink(`https://mobile.kampusone.app/post?id=${id.toUpperCase()}`)).toEqual({ type: "content", kind: "POST", id });
  expect(readLink(`<https://kampusone.app/s/study-group/${id}|open>`)).toEqual({ type: "group", kind: "GROUP", id });
});
it("refuses other hosts and other shapes", () => {
  for (const link of [`https://kampusone.app.evil.com/s/post/${id}`, `http://kampusone.app/s/post/${id}`, `https://evil.com/s/post/${id}`, "https://kampusone.app/s/post/12", `https://kampusone.app/s/secret/${id}`, "take this down"]) expect(readLink(link)).toBeNull();
});
it("finds every link in a message", () => {
  expect(linksIn(`Take down https://kampusone.app/s/post/${id}, and https://kampusone.app/s/event/${id}.`).map((target) => target.type === "content" ? target.kind : "")).toEqual(["POST", "EVENT"]);
});
