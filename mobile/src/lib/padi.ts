export type PadiProfile = {
  name: string;
  age: string;
  hobbies: string;
  dislikes: string;
  tribe: string;
  religion: string;
  selfie: string;
};
export const defaults: PadiProfile = {
  name: "",
  age: "",
  hobbies: "",
  dislikes: "",
  tribe: "",
  religion: "",
  selfie: "",
};
export function profileReady(value: unknown): value is PadiProfile {
  if (!value || typeof value !== "object") return false;
  const p = value as PadiProfile;
  return (
    Object.keys(defaults).every((k) => typeof p[k as keyof PadiProfile] === "string") &&
    p.name.trim().split(/\s+/).length >= 2 &&
    /^[1-9]\d{0,2}$/.test(p.age) &&
    Number(p.age) <= 120 &&
    !!p.hobbies.trim() &&
    !!p.dislikes.trim() &&
    (!p.selfie || (/^data:image\/jpeg;base64,[a-zA-Z0-9+/=]+$/.test(p.selfie) && p.selfie.length <= 150000))
  );
}
export type RoomDraft = { area: string; description: string; price: string; free: boolean; photos: string[] };
export const emptyRoom: RoomDraft = { area: "", description: "", price: "", free: true, photos: [] };
export function validRoom(r: RoomDraft) {
  return (
    r.area.trim().length >= 2 &&
    r.description.trim().length >= 10 &&
    r.photos.length === 5 &&
    new Set(r.photos).size === 5 &&
    (r.free || /^[1-9][0-9]{0,7}$/.test(r.price))
  );
}
// Private profile data never travels with a listing or request.
export function introduction(p: PadiProfile) {
  return {
    name: p.name.trim().split(/\s+/)[0],
    age: p.age,
    hobbies: p.hobbies.trim(),
    dislikes: p.dislikes.trim(),
  };
}
export function privateIntro(profile: PadiProfile, room: boolean) {
  const name = profile.name.trim().split(/\s+/)[0];
  return (
    "Hi, I’m " +
    name +
    ". " +
    (room
      ? "I saw your room on Padi. Is it still available?"
      : "I saw your request on Padi. Are you still looking for a roommate?") +
    "\nI enjoy " +
    profile.hobbies.trim() +
    ". I prefer to avoid " +
    profile.dislikes.trim() +
    "."
  );
}
// Pass only a random handle through navigation. Never put message or profile data into a URL.
let staged: { owner: string; key: string; target: string; until: number; body: string } | undefined;
export function stagePadi(owner: string, key: string, target: string, body: string) {
  staged = { owner, key, target, body, until: Date.now() + 60000 };
}
export function readPadiDraft(owner?: string, key?: string, target?: string) {
  if (
    !owner ||
    !key ||
    !target ||
    !staged ||
    staged.owner !== owner ||
    staged.key !== key ||
    staged.target !== target ||
    Date.now() >= staged.until
  )
    return "";
  return staged.body;
}
export function discardPadi(key?: string) {
  if (staged?.key === key) staged = undefined;
}

// Five JPEG data URLs, the longest UTF-8 field values and the encrypted-draft
// envelope must fit a single 256 KiB snapshot. The Worker allows up to 800 KiB.
export const padiPhotoLimit = 48000;
const jpegPrefix = "data:image/jpeg;base64,";
export function padiJpeg(value: string | null | undefined) {
  // Some Android encoders wrap lines or return a full data URL.
  const raw = value
    ?.trim()
    .replace(/^data:image\/jpe?g;base64,/i, "")
    .replace(/\s/g, "");
  if (!raw || raw.length < 80 || raw.length % 4 === 1 || !/^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(raw))
    return null;
  const url = jpegPrefix + raw.padEnd(Math.ceil(raw.length / 4) * 4, "=");
  return url.length <= padiPhotoLimit ? url : null;
}

export function restoreRoom(value: unknown): RoomDraft {
  const room = value as RoomDraft;
  if (
    !room ||
    typeof room.area !== "string" ||
    room.area.length > 80 ||
    typeof room.description !== "string" ||
    room.description.length > 700 ||
    typeof room.price !== "string" ||
    !/^\d{0,8}$/.test(room.price) ||
    typeof room.free !== "boolean" ||
    !Array.isArray(room.photos) ||
    room.photos.length > 5 ||
    room.photos.some((photo) => typeof photo !== "string" || photo !== padiJpeg(photo)) ||
    new Set(room.photos).size !== room.photos.length
  )
    throw Error("Your saved room couldn’t be read safely. Retry to restore your draft.");
  return {
    area: room.area,
    description: room.description,
    price: room.price,
    free: room.free,
    photos: room.photos,
  };
}
export function setRoomPhoto(photos: string[], index: number, photo: string | null) {
  if (!Number.isInteger(index) || index < 0 || index > photos.length || index >= 5)
    throw Error("Choose a room photo to replace.");
  if (photo === null) return photos.filter((_, i) => i !== index);
  if (photo !== padiJpeg(photo)) throw Error("This photo could not be prepared. Choose another one.");
  if (photos.some((item, i) => item === photo && index !== i))
    throw Error("Choose five different views of the room.");
  const updated = [...photos];
  updated[index] = photo;
  return updated;
}

export function listingPayload(room: RoomDraft, profile: PadiProfile) {
  if (!profileReady(profile)) throw Error("Complete your introduction before listing a room.");
  if (!validRoom(restoreRoom(room))) throw Error("Add five photos, an area, a description and a valid rent.");
  return {
    area: room.area.trim(),
    description: room.description.trim(),
    photos: room.photos,
    price: room.free ? 0 : Number(room.price),
    intro: introduction(profile),
  };
}
