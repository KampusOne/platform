import { describe, expect, it } from "vitest";
import { mailThread, newWords, plainWords, readReceived, sentByOwner } from "./support-mail";

const id = "0b9f3c1e-1a2b-4c3d-8e4f-5a6b7c8d9e0f";
describe("an email to support", () => {
  it("keeps only what the person wrote now", () => {
    expect(newWords("I did not insult anyone. Please look again.\n\nOn Tue, 29 Dec 2026 at 15:30, KampusOne <hello@kampusone.app>\nwrote:\n> Your post was taken down")).toBe("I did not insult anyone. Please look again.");
    expect(newWords("Please help\n\n-----Original Message-----\nFrom: KampusOne")).toBe("Please help");
    expect(newWords("Thanks\nFrom: KampusOne <hello@kampusone.app>\nSent: Tuesday")).toBe("Thanks");
    expect(newWords("On Monday I posted this and it is gone.\nWhy?")).toBe("On Monday I posted this and it is gone.\nWhy?");
  });
  it("reads an HTML email as words", () => {
    expect(plainWords("<style>p{}</style><p>Hello&nbsp;there</p><p>Tom &amp; Ada<br>bye</p><blockquote>old</blockquote>")).toBe("Hello there\nTom & Ada\nbye");
  });
  it("finds the sender, the conversation and whether the sender was confirmed", () => {
    const mail = readReceived({ from: "ada@gmail.com", subject: "Re: Your post was taken down", text: "Please look again", message_id: "<abc@mail.gmail.com>", headers: { From: '"Ada Obi" <Ada@gmail.com>', "In-Reply-To": `<decision-post-${id}@kampusone.app>`, "Authentication-Results": "mx.example; dkim=pass header.i=@gmail.com header.s=20230601; spf=pass" } })!;
    expect(mail).toMatchObject({ from: "ada@gmail.com", fromName: "Ada Obi", automatic: false, trusted: true, references: [`decision-post-${id}@kampusone.app`] });
  });
  it("does not answer machines", () => {
    expect(readReceived({ from: "ada@gmail.com", text: "I am away", headers: { "auto-submitted": "auto-replied" } })!.automatic).toBe(true);
    expect(readReceived({ from: "mailer-daemon@googlemail.com", text: "Address not found", headers: {} })!.automatic).toBe(true);
    expect(readReceived({ from: "ada@gmail.com", text: "Hello", headers: { "auto-submitted": "no" } })!.automatic).toBe(false);
  });
  it("does not trust a sender whose domain did not sign", () => {
    expect(sentByOwner({ "authentication-results": "mx; dkim=pass header.d=evil.com" }, "ada@gmail.com")).toBe(false);
    expect(sentByOwner({}, "ada@gmail.com")).toBe(false);
    expect(sentByOwner({ "authentication-results": "mx; dmarc=pass (p=REJECT) header.from=gmail.com" }, "ada@gmail.com")).toBe(true);
  });
  it("keeps our answers in one conversation", () => {
    expect(mailThread(`support-mail:${id}:receipt`)?.References).toBe(`<support-${id}@kampusone.app>`);
    expect(mailThread(`decision:POST:${id}:1767000000000`)?.["In-Reply-To"]).toBe(`<decision-post-${id}@kampusone.app>`);
    expect(mailThread("account-restored:1")).toBeNull();
  });
});
