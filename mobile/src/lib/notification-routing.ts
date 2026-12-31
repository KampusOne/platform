/** Legacy support notifications pointed at the general help screen. Keep the
 * original private ticket link intact when the server provided one. */
export function notificationPath(value: unknown) {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    /[\\\u0000-\u001f]/.test(value)
  )
    return null;
  const path = value.replace(/([?&])button=[^&#]*(&?)/, (_, before: string, after: string) => (after ? before : ""));
  return path === "/support" ? "/support?history=1" : path;
}
/** The words on the button of a notice travel in its address. A version that
 * does not know them still opens the right screen. */
export function notificationButton(value: unknown) {
  const words = notificationPath(value) ? /[?&]button=([^&#]{1,120})/.exec(String(value))?.[1] : undefined;
  if (!words) return null;
  try {
    return decodeURIComponent(words).replace(/\s+/g, " ").trim().slice(0, 32) || null;
  } catch {
    return null;
  }
}

/** Build a normal back stack for taps from outside the app, including cold launches. */
export function notificationParent(path: string) {
  switch (path.split("?")[0]) {
    case "/conversation": return "/messages";
    case "/post": return "/(tabs)/feed";
    case "/notice": return "/notifications";
    default: return null;
  }
}

export function isAlarmCategory(category: unknown) {
  return category === "k1-alarm" || category === "k1-class";
}

export function notificationBehavior(content: {
  categoryIdentifier?: string | null;
  title?: string | null;
  body?: string | null;
  sound?: unknown;
}) {
  const alarm = isAlarmCategory(content.categoryIdentifier);
  const visible = alarm || Boolean(content.title || content.body);
  // The foreground toast already confirms a save. Keep its system copy in the tray.
  if (content.categoryIdentifier === "k1-bookmark")
    return {shouldShowBanner:false, shouldShowList:visible, shouldSetBadge:false, shouldPlaySound:false};
  return {
    shouldShowBanner: visible,
    shouldShowList: visible,
    shouldSetBadge: visible && !alarm,
    shouldPlaySound: alarm ? Boolean(content.sound) : visible,
  };
}

/** FCM may deliver a JSON body as a string when Android launches a cold app. */
export function notificationData(data: Record<string, unknown>) {
  if (typeof data.path === "string" || typeof data.body !== "string") return data;
  try {
    const value = JSON.parse(data.body);
    if (value && typeof value === "object" && !Array.isArray(value))
      return { ...value, ...data } as Record<string, unknown>;
  } catch {
    /* A display body is not routing data. */
  }
  return data;
}

export function noticeDate(createdAt: string | null, now = new Date()) {
  const at = new Date(createdAt ?? "");
  if (!Number.isFinite(at.getTime())) return { group: "Earlier", time: "" };
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const group =
    at.toDateString() === now.toDateString()
      ? "Today"
      : at.toDateString() === yesterday.toDateString()
        ? "Yesterday"
        : "Earlier";
  const time =
    group === "Earlier"
      ? at.toLocaleDateString("en-NG", { day: "numeric", month: "short" })
      : at.toLocaleTimeString("en-NG", { hour: "numeric", minute: "2-digit" });
  return { group, time };
}
