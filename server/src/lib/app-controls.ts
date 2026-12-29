import { createMiddleware } from "hono/factory";
import type { Bindings, Variables } from "../types";
import { AppError } from "./errors";
import { setting, type Setting } from "./platform-settings";

type Switch = Exclude<keyof Setting<"app_controls">, "notice">;
/** What each switch pauses. Reading, webhooks and finished payments always keep working. */
const rules: { control: Switch; methods: string[]; path: RegExp; message: string }[] = [
  { control: "signups", methods: ["POST"], path: /^\/v1\/auth\/(?:register|social\/complete)\/?$/, message: "New sign-ups are paused for a short time. Please try again later." },
  { control: "feedPosting", methods: ["POST"], path: /^\/v1\/student\/(?:feed(?:\/campus-post|\/[0-9a-f-]{36}\/comments)?|publishing\/posts)\/?$/, message: "Posting is paused for a short time. Your draft is kept." },
  { control: "stories", methods: ["POST"], path: /^\/v1\/stories\/?$/, message: "Stories are paused for a short time." },
  { control: "voiceRooms", methods: ["POST"], path: /^\/v1\/voice\/action\/?$/, message: "Voice rooms are paused for a short time." },
  { control: "kira", methods: ["POST"], path: /^\/v1\/ai(?:\/(?:lesson|narrate|transcribe|live|document-pages|actions\/confirm))?\/?$/, message: "Kira is resting for a short time. Your message is kept." },
  { control: "marketplace", methods: ["POST", "PUT"], path: /^\/v1\/(?:student\/(?:orders|order-quotes)|agents\/products(?:\/[0-9a-f-]{36})?)\/?$/, message: "The marketplace is paused for a short time. Existing orders are not affected." },
  { control: "payments", methods: ["POST"], path: /^\/v1\/(?:payments\/initialize|student\/orders|ai\/subscription-checkout|campus\/collections\/[0-9a-f-]{36}\/pay|tutor-commerce\/purchases(?:\/[0-9a-f-]{36}\/payment)?|student\/tutorial-bookings|writing-review\/report|agents\/rider-commission-checkout)\/?$/, message: "New payments are paused for a short time. You have not been charged." },
];

/** Only a request that a switch could pause looks at the switches, so ordinary reads stay fast. */
export const appControls = createMiddleware<{ Bindings: Bindings; Variables: Variables }>(async (c, next) => {
  const matching = rules.filter((rule) => rule.methods.includes(c.req.method) && rule.path.test(c.req.path));
  if (matching.length) {
    const switches = await setting(c.env, "app_controls"), paused = matching.find((rule) => switches[rule.control] === false);
    if (paused) throw new AppError(503, "FEATURE_DISABLED", paused.message);
  }
  await next();
});
