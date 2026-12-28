import * as Clipboard from "expo-clipboard";
import { Platform, Share } from "react-native";
import { approvedSharedUrl, sharedLink, type ShareKind } from "./shared-links";
export type SharedContent = {
  url: string;
  title: string;
  message?: string | undefined;
};
// A receipt is a deliberate text export. It never creates an addressable URL.
export type SharedReceipt = {
  title: "KampusOne receipt";
  message: string;
  url?: never;
};
export type SharePayload = SharedContent | SharedReceipt;
export type ShareOutcome = "shared" | "copied" | "cancelled" | "manual";
type Handler = (content: SharePayload) => Promise<ShareOutcome>;
let handler: Handler | null = null;
export function registerShareSheet(next: Handler) {
  handler = next;
  return () => {
    if (handler === next) handler = null;
  };
}
export async function copySharedLink(url: string) {
  if (!approvedSharedUrl(url)) throw new Error("This link is not supported.");
  return Clipboard.setStringAsync(url);
}
export async function copyShare(content: SharePayload) {
  return content.url === undefined ? Clipboard.setStringAsync(content.message) : copySharedLink(content.url);
}
export async function systemShare(
  content: SharePayload,
): Promise<ShareOutcome> {
  const text = [content.message || content.title, content.url]
    .filter(Boolean)
    .join("\n");
  if (Platform.OS === "web") {
    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({
          title: content.title,
          text: content.message || content.title,
          ...(content.url ? {url: content.url} : {}),
        });
        return "shared";
      } catch (e) {
        if (e instanceof Error && e.name === "AbortError") return "cancelled";
        throw e;
      }
    }
    try {
      return (await copyShare(content)) ? "copied" : "manual";
    } catch {
      return "manual";
    }
  }
  const result = await Share.share(
    Platform.OS === "ios" && content.url
      ? {
          url: content.url,
          message: content.message || content.title,
          title: content.title,
        }
      : { message: text, title: content.title },
  );
  return result.action === Share.dismissedAction ? "cancelled" : "shared";
}

const receiptStatuses = new Set(["PAID", "ACCEPTED", "PROCESSING", "PREPARING", "READY",
  "DISPATCHED", "IN_TRANSIT", "DELIVERED", "COMPLETED"]);

// The amount confirmed by the payment provider can differ from the order
// total, for example when the rider collects the balance on delivery.
export async function sharePaymentReceipt(payment: {
  status: string;
  amount_kobo?: number;
  completed_at?: string | null;
}): Promise<ShareOutcome> {
  const paid = Number(payment.amount_kobo);
  if (payment.status !== "SUCCEEDED" || !Number.isSafeInteger(paid) || paid <= 0)
    throw new Error("This receipt is unavailable.");
  const date = new Date(payment.completed_at ?? "");
  const title = "KampusOne receipt";
  const message = [
    title, "Payment confirmed",
    Number.isFinite(date.getTime()) ? "Payment date · " + date.toLocaleDateString("en-GB", {timeZone:"Africa/Lagos"}) : "",
    "Paid online · " + new Intl.NumberFormat("en-NG", {style:"currency", currency:"NGN"}).format(paid / 100),
  ].filter(Boolean).join("\n");
  const receipt: SharedReceipt = {title, message};
  return handler ? handler(receipt) : systemShare(receipt);
}

export async function shareOrderReceipt(order: {
  status: string;
  total_kobo: number;
  created_at?: string;
}, items: {quantity:number; unit_price_kobo:number}[]): Promise<ShareOutcome> {
  const total = Number(order.total_kobo);
  if (!receiptStatuses.has(order.status) || !Number.isSafeInteger(total) || total < 0)
    throw new Error("This receipt is unavailable.");
  const amount = new Intl.NumberFormat("en-NG", {style:"currency", currency:"NGN"});
  const date = new Date(order.created_at ?? "");
  // Do not include any identifiers, contact details, free text from checkout,
  // pickup instructions, bank data, item descriptions or fulfilment codes.
  const title = "KampusOne receipt";
  const quantity = items.reduce((n, item) => n + Number(item.quantity), 0);
  const summary = quantity > 0 && Number.isSafeInteger(quantity)
    ? quantity + (quantity === 1 ? " item" : " items") : "";
  const message = [
    title, "Payment confirmed",
    Number.isFinite(date.getTime()) ? "Order date · " + date.toLocaleDateString("en-GB", {timeZone:"Africa/Lagos"}) : "",
    summary,
    "Total · " + amount.format(total / 100),
  ].filter(Boolean).join("\n");
  const receipt: SharedReceipt = {title, message};
  return handler ? handler(receipt) : systemShare(receipt);
}
export async function shareContent(
  content: SharedContent,
): Promise<ShareOutcome> {
  if (
    !approvedSharedUrl(content.url) ||
    !content.title.trim() ||
    content.title.length > 250 ||
    (content.message?.length ?? 0) > 4300
  )
    throw new Error("This content could not be shared. Try a shorter excerpt.");
  return handler ? handler(content) : systemShare(content);
}
export function shareItem(
  kind: ShareKind,
  id: string,
  title: string,
  message?: string,
) {
  return shareContent({
    url: sharedLink(kind, id),
    title: title.slice(0, 250),
    message,
  });
}
