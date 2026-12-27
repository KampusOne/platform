import { Hono } from "hono";
import { requireAuth } from "../middleware/auth";
import type { Bindings, Variables } from "../types";

/** Android SDK keys are public client identifiers. They are still served only to signed-in accounts. */
export const giphyRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const androidKey = (value: string | undefined) => {
  const key = value?.trim();
  return key && /^[a-zA-Z0-9]{32}$/.test(key) ? key : undefined;
};
giphyRoutes.get("/config", requireAuth, (c) => {
  c.header("Cache-Control", "private, no-store");
  const publicKey = androidKey(c.env.GIPHY_ANDROID_PUBLIC_KEY), stickerKey = androidKey(c.env.GIPHY_ANDROID_STICKER_PUBLIC_KEY);
  if ((c.env.GIPHY_ANDROID_ENABLED != null && c.env.GIPHY_ANDROID_ENABLED !== "true") || (!publicKey && !stickerKey)) return c.json({ enabled: false });
  return c.json({ enabled: true, publicKey, stickerKey });
});
