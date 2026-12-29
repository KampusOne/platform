import { describe, expect, it } from "vitest";
import { composeBroadcastPayload, firstName, nameMark, type EmailContent } from "../services/broadcast-delivery";
import { emailStyles, renderStyledEmail, webAddress } from "./email-styles";

const base = { subject: "Resumption moves to 12 January", body: "Hi {name},\n\n**Benin City.** Hostels open early.\n\n## What changes\n\n- One\n- Two\n\nWhen: Monday 12 January\nWhere: Main hall\n\nCode: EXAM50\n\n![Gate](https://kampusone.app/email/campus.jpg)\n\n[Read](https://kampusone.app/blog) <script>alert(1)</script>", senderName: "KampusOne", kind: "MARKETING" as const, postalAddress: "1 Campus Road", unsubscribeUrl: "https://api.kampusone.app/v1/email/unsubscribe/x" };
describe("the looks an email can have", () => {
  it("shows the banner, the text, the button and the way out in every look", () => {
    for (const style of emailStyles.filter((name) => name !== "night")) {
      const { html, text } = renderStyledEmail({ ...base, design: { style, banner: "https://kampusone.app/email/news.jpg", bannerAlt: "A newspaper", heading: "A heading", button: { label: "Open it", url: "https://kampusone.app" } } });
      for (const part of ["https://kampusone.app/email/news.jpg", "A newspaper", "A heading", "Open it", "Unsubscribe", "1 Campus Road", "EXAM50", "Main hall", "&lt;script&gt;"]) expect(html, style + part).toContain(part);
      expect(html).not.toContain("<script>");
      expect(html.length, style).toBeLessThan(15_000);
      expect(text).toContain("Unsubscribe: https://");
      expect(text).toContain("Open it: https://kampusone.app/");
    }
  });
  it("leaves out addresses that are not safe", () => {
    expect(webAddress("javascript:alert(1)")).toBeNull();
    expect(webAddress("http://example.com/a.jpg")).toBeNull();
    const { html } = renderStyledEmail({ ...base, body: "[x](javascript:alert(1)) text", design: { style: "poster", banner: "javascript:alert(1)", button: { label: "Go", url: "data:text/html,hi" } } });
    expect(html).not.toContain('href="javascript');
    expect(html).not.toContain("data:text");
    expect(html).not.toContain("<img");
  });
  it("needs no wide table, so it fits a phone", () => {
    for (const style of emailStyles) expect(renderStyledEmail({ ...base, design: { style } }).html).toContain("max-width:640px");
  });
});
describe("first names", () => {
  const content: EmailContent = { from: "KampusOne <hello@kampusone.app>", subject: "{name}, your exam is near", body: "Hi {Name},\n\nGood luck.", senderName: "KampusOne", kind: "OPERATIONAL", postalAddress: "", apiOrigin: "https://api.kampusone.app", design: { style: "letter" } };
  it("puts the reader's own first name in, and a friendly word when there is none", () => {
    expect(composeBroadcastPayload(content, "a@b.co", "t", true, firstName("Gideon Osagie")).html).toContain("Hi Gideon,");
    expect(composeBroadcastPayload(content, "a@b.co", "t", true, firstName("Gideon Osagie")).subject).toBe("[Test] Gideon, your exam is near");
    expect(firstName("KampusOne member")).toBe("there"); expect(firstName(null)).toBe("there"); expect(firstName('"><img src=x>')).toBe("img");
    expect(firstName("Chidi’m O'Brien")).toBe("Chidi’m");
  });
  it("keeps one mark in the shared copy, which the database replaces for each person", () => {
    const shared = JSON.stringify(composeBroadcastPayload(content, "recipient@example.invalid", "t"));
    expect(shared).toContain(nameMark);
    expect((JSON.parse(shared.replaceAll(nameMark, firstName("Ada O'Neil"))) as { html: string }).html).toContain("Hi Ada,");
  });
  it("still sends the first template when no look was chosen", () => {
    const { design, ...plain } = content; void design;
    expect(composeBroadcastPayload(plain, "a@b.co", "t").html).toContain('bgcolor="#C35D38"');
  });
});
