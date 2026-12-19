import test from "node:test";
import assert from "node:assert/strict";
import { eventPayload, registrationLink, ticketAction } from "../src/lib/event-planning.ts";
import { selectedActivityDate } from "../src/lib/campus-activity-date.ts";

const draft = {
  title: "  Faculty night  ",
  venue: " Hall 3 ",
  description: "Doors open at 5.",
  price: "1750",
  ticketed: false,
  link: "https://example.org/register",
  requestId: crypto.randomUUID(),
  images: ["cover", "second"].map((id) => ({ id, kind: "post", private: false })),
};
const start = selectedActivityDate("2090-09-10", "18:30");
test("announcements and tickets cannot accidentally publish one another’s hidden fields", () => {
  const announcement = eventPayload(draft, start);
  assert.equal(announcement.kind, "announcement");
  assert.equal(announcement.registrationUrl, draft.link);
  assert.ok(!("price" in announcement));
  assert.deepEqual(announcement.mediaIds, ["cover", "second"]);
  assert.equal(announcement.startsAt, start.toISOString());
  const ticket = eventPayload({ ...draft, ticketed: true }, start);
  assert.equal(ticket.kind, "ticketed");
  assert.equal(ticket.price, 1750);
  assert.equal(ticket.title, "Faculty night");
  assert.equal(ticket.venue, "Hall 3");
  assert.equal(ticket.requestId, draft.requestId);
  assert.ok(!("registrationUrl" in ticket));
});
test("invalid prices, past dates, missing venues, repeated or private photos and unsafe links fail before publication", () => {
  for (const price of ["99", "500001", "0", "", "12e3", "109.50", "-120"])
    assert.throws(() => eventPayload({ ...draft, price, ticketed: true }, start));
  for (const price of ["100", "500000"])
    assert.equal(eventPayload({ ...draft, price, ticketed: true }, start).price, +price);
  for (const date of [null, new Date(0), selectedActivityDate("2090-02-30", "18:00")])
    assert.throws(() => eventPayload(draft, date));
  assert.throws(() => eventPayload({ ...draft, venue: " " }, start));
  assert.throws(() => eventPayload({ ...draft, images: [...draft.images, ...draft.images] }, start));
  assert.throws(() => eventPayload({ ...draft, images: [{ ...draft.images[0], private: true }] }, start));
  for (const link of [
    "javascript:alert(1)",
    "http://example.org",
    "https://example.org@phish.invalid",
    "bad",
  ])
    assert.throws(() => registrationLink(link));
});
test("a pending order is never a ticket, and confirmed receipts stay accessible after sales close", () => {
  const event = {
    collection_id: "collection",
    mine: false,
    closed: false,
    started: false,
    ticket_no: null,
    pending: false,
    price: 2500,
  };
  assert.equal(ticketAction(event), "Buy ticket · ₦2,500");
  assert.equal(ticketAction({ ...event, collection_id: null }), null);
  assert.equal(ticketAction({ ...event, mine: true }), null);
  for (const state of [{ started: true }, { closed: true }]) {
    assert.equal(ticketAction({ ...event, ...state }), "Ticket sales closed");
    assert.equal(ticketAction({ ...event, ...state, pending: true }), "Check payment");
    assert.equal(ticketAction({ ...event, ...state, ticket_no: 4 }), "View ticket #4");
  }
});
