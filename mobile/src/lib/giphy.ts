// Persist only a content ID and a human-readable type. Rendition URLs, API
// responses and media bytes are never part of a KampusOne message or upload.
export type GiphyKind = "GIF" | "Sticker";
export type GiphyRef = { source: "GIPHY"; kind: GiphyKind; id: string; caption: string };
export type GiphyAsset = { kind: GiphyKind; id: string; label: string; uri: string };
export type GiphyRequest =
  | { kind: GiphyKind; query: string; offset: number }
  | { kind: GiphyKind; id: string };

export const GIPHY_PAGE_SIZE = 6;
const validId = /^[A-Za-z0-9_-]{1,64}$/;
export function giphyText(item: Pick<GiphyAsset, "kind" | "id">) {
  if (!validId.test(item.id)) throw new Error("Unavailable media.");
  return "[" + item.kind + " by GIPHY · " + item.id + "]";
}
export function giphyReference(body: string): GiphyRef | undefined {
  const match = /\[(GIF|Sticker) by GIPHY · ([A-Za-z0-9_-]{1,64})\]/.exec(body);
  if (!match?.[2]) return;
  // Preserve manually written text on either side of the marker.
  const caption = (body.slice(0, match.index) + body.slice(match.index + match[0].length)).trim();
  return { source: "GIPHY", kind: match[1] === "Sticker" ? "Sticker" : "GIF", id: match[2], caption };
}

export function giphyRequestUrl(publicKey: string, request: GiphyRequest) {
  if (!/^[a-zA-Z0-9]{32}$/.test(publicKey)) throw new Error("GIPHY unavailable.");
  let endpoint: string;
  const params = new URLSearchParams({api_key: publicKey});
  if ("id" in request) {
    if (!validId.test(request.id)) throw new Error("Invalid GIPHY ID.");
    endpoint = "gifs/" + request.id;
  } else {
    const query = request.query.trim();
    if (query.length > 50 || !Number.isInteger(request.offset) || request.offset < 0 || request.offset > 96) {
      throw new Error("Check your search.");
    }
    endpoint = (request.kind === "GIF" ? "gifs" : "stickers") + (query ? "/search" : "/trending");
    if (query) params.set("q", query);
    params.set("rating", "g");
    params.set("limit", String(GIPHY_PAGE_SIZE));
    params.set("offset", String(request.offset));
  }
  return "https://api.giphy.com/v1/" + endpoint + "?" + params.toString();
}

type RecordValue = Record<string, unknown>;
function object(value: unknown): RecordValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid GIPHY reply.");
  return value as RecordValue;
}

export function giphyAssets(response: unknown, request: GiphyRequest, reducedMotion: boolean): GiphyAsset[] {
  const data = object(response).data;
  const detail = "id" in request;
  const rows = detail ? [data] : data;
  if (!Array.isArray(rows) || rows.length > GIPHY_PAGE_SIZE) throw new Error("Invalid GIPHY results.");
  // Keep the provider's original order and intact rendition URLs. If the
  // response is unusable, reject the page instead of silently reshuffling it.
  return rows.map((row) => {
    const { id, title, rating, images } = object(row);
    if (rating !== "g" || typeof id !== "string" || !validId.test(id) ||
        (detail && request.id !== id)) throw new Error("Unavailable GIPHY content.");
    const name = reducedMotion ? "fixed_height_still" : detail ? "fixed_height" : "fixed_height_small";
    const uri = object(object(images)[name]).url;
    if (typeof uri !== "string" || uri.length > 4096 || !/^https:\/\/media\d*\.giphy\.com\//.test(uri)) {
      throw new Error("Invalid GIPHY rendition.");
    }
    return { id, label: typeof title === "string" && title.trim() ? title.slice(0, 120) : request.kind,
      kind: request.kind, uri };
  });
}
