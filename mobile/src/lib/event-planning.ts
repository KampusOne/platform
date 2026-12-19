import type { UploadedFile } from "./uploads";

export type EventDraft = {
  requestId: string;
  kind: "EVENT";
  title: string;
  venue: string;
  description: string;
  date: string;
  time: string;
  images: UploadedFile[];
  ticketed: boolean;
  price: string;
  link: string;
};

export function registrationLink(text: string) {
  try {
    const url = new URL(text.trim());
    if (url.protocol === "https:" && !url.username && !url.password && text.trim().length <= 2000)
      return url.href;
  } catch {
    /* Surface the same validation message for all malformed links. */
  }
  throw new Error("Use a secure registration link beginning with https://");
}

export function eventPayload(draft: EventDraft, start: Date | null) {
  const { requestId, images, ticketed, link } = draft;
  const title = draft.title.trim(),
    venue = draft.venue.trim(),
    description = draft.description.trim();
  if (title.length < 3 || title.length > 100) throw Error("Add a title of 3 to 100 characters.");
  if (!description || !venue) throw Error("Add a description and venue.");
  if (!start || !(start.getTime() > Date.now())) throw Error("Choose a future date and time.");
  const mediaIds = images.map((image) => image.id);
  if (
    images.length > 5 ||
    images.some((image) => image.kind !== "post" || image.private) ||
    new Set(mediaIds).size !== images.length
  )
    throw Error("Use up to five different event photos.");
  const base = { requestId, title, description, venue, startsAt: start.toISOString(), mediaIds };
  if (!ticketed)
    return {
      ...base,
      kind: "announcement",
      ...(link.trim() ? { registrationUrl: registrationLink(link) } : {}),
    };
  const price = Number(draft.price);
  if (!/^\d+$/.test(draft.price) || !Number.isInteger(price) || price < 100 || price > 500000)
    throw Error("Choose a whole naira price between ₦100 and ₦500,000.");
  return { ...base, kind: "ticketed", price };
}

export type TicketState = {
  collection_id: string | null;
  mine: boolean;
  ticket_no: number | null;
  pending: boolean;
  started: boolean;
  closed: boolean;
  price: number | null;
};

export function ticketAction(event: TicketState) {
  if (!event.collection_id || event.mine) return null;
  if (event.ticket_no) return "View ticket #" + event.ticket_no;
  if (event.pending) return "Check payment";
  if (event.closed || event.started) return "Ticket sales closed";
  return "Buy ticket · ₦" + event.price?.toLocaleString("en-US");
}
