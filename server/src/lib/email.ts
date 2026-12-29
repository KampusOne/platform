import type { Bindings } from "../types";
import { AppError } from "./errors";
import { renderTransactionalEmail } from "./email-template";

type MailKind = "kira-receipt" | "academic-change" | "identity-change" | "verification" | "password-reset" | "agent-login" | "welcome" | "exam-awareness" | "staff-access" | "account-deletion";

type MailInput = {
  to: string;
  firstName?: string | null;
  code?: string;
  kind: MailKind;
  /** Where a new staff member signs in. */
  link?: string;
  receipt?: { plan: string; amount: string; reference: string; paid: string; starts: string; ends: string };
  idempotencyKey: string;
};

const DEFAULT_FROM_EMAIL = "KampusOne <hello@kampusone.app>";

const copy = {
  "kira-receipt": {
    subject: "Your KampusOne subscription receipt", label: "Payment receipt",
    heading: "Your payment is confirmed", intro: "Thank you for subscribing.",
  },
  "academic-change": {
    subject: "Confirm your academic details", label: "Account security", heading: "Changing your academic details?",
    intro: "Use this code only if you asked to change your university, programme, study dates, level or matric number.",
    note: "This code expires in 10 minutes. Never share it with anyone. If you did not make this request, ignore this email.",
  },
  "identity-change": {
    subject: "Confirm your profile changes", label: "Account security", heading: "Changing your name or username?",
    intro: "Use this code only if you asked to change your name or username on KampusOne.",
    note: "This code expires in 10 minutes. Never share it with anyone. If you did not make this request, ignore this email.",
  },
  'exam-awareness': {
    subject: 'Confirm your exam awareness', label: 'Exam alarms', heading: 'Ready for your paper?',
    intro: 'Enter this code in KampusOne to confirm you are awake and aware of your first paper today. This disables the remaining exam alarms for today only.',
    note: 'The code expires in 10 minutes. Keep your alarms enabled if you might fall asleep again.',
  },
  verification: {
    subject: "Verify your KampusOne email",
    label: "Email verification",
    heading: "Verify your email",
    intro: "Use the six digit code below to finish creating your KampusOne account.",
    note: "This code expires in 10 minutes and can be used once. Never send this code to another person.",
  },
  "password-reset": {
    subject: "Reset your KampusOne password",
    label: "Password reset",
    heading: "Reset your password",
    intro: "Use the code below to choose a new password. If you did not request this, you can ignore this email.",
    note: "This code expires in 10 minutes and can be used once.",
  },
  "agent-login": {
    subject: "Your KampusOne agent sign-in code",
    label: "Agent sign in",
    heading: "Continue to your agent workspace",
    intro: "Use this one-time code to continue with your existing KampusOne account.",
    note: "This code expires in 10 minutes and can be used once.",
  },
  "account-deletion": {
    subject: "Confirm that you want to delete your account", label: "Account security", heading: "Deleting your KampusOne account?",
    intro: "Use this code only if you asked to delete your account. Your profile, posts and study history leave the app at once and cannot be brought back. For 24 months we keep one locked record of your details, posts, payments and support messages, for fraud, disputes and the law. Then it is deleted.",
    note: "This code expires in 10 minutes. If you did not ask for it, change your password now and tell support.",
  },
  "staff-access": {
    subject: "You can now open the KampusOne dashboard",
    label: "Staff access",
    heading: "Your dashboard is ready",
    intro: "The owner of KampusOne gave you staff access with this email address. Open the dashboard, choose “Forgot your password?”, enter this address and set your own password with the code we send you.",
    note: "If you did not expect this, ignore this email. Nobody at KampusOne will ever ask for your password.",
  },
  welcome: {
    subject: "Welcome to KampusOne",
    label: "Welcome aboard",
    heading: "Welcome to KampusOne.",
    intro: "Your account is ready. Keep track of classes, explore your campus, find study resources and stay connected—all in one place.",
  },
} as const;

function transactionalEmail(input: MailInput) {
  const content = copy[input.kind];
  return renderTransactionalEmail({
    subject: content.subject,
    label: content.label,
    heading: content.heading,
    intro: input.kind === "kira-receipt" && input.receipt
      ? "We received " + input.receipt.amount + " for " + input.receipt.plan + " on " + input.receipt.paid +
        ". Your access runs from " + input.receipt.starts + " to " + input.receipt.ends + ". There is no automatic renewal."
      : content.intro,
    ...(input.kind === "kira-receipt" && input.receipt ? { note: "Payment reference " + input.receipt.reference } : {}),
    ...(input.firstName !== undefined ? { firstName: input.firstName } : {}),
    ...(input.code !== undefined ? { code: input.code } : {}),
    recipientEmail: input.to,
    ...(input.kind === "welcome"
      ? { actionLabel: "Open KampusOne", actionUrl: "https://kampusone.app/download" }
      : input.kind === "staff-access" && input.link ? { actionLabel: "Open the dashboard", actionUrl: input.link } : {}),
    ...("note" in content && content.note ? { note: content.note } : {}),
  });
}

function resolveFromEmail(configured: string) {
  const trimmed = configured.trim();
  const bracketed = trimmed.match(/<([^>]+)>$/)?.[1];
  const address = (bracketed ?? trimmed).trim().toLowerCase();
  const domain = address.split("@")[1];
  if (domain === "kampusone.app") return `KampusOne <${address}>`;

  console.warn(JSON.stringify({
    level: "warn",
    event: "email.sender.fallback",
    configuredDomain: domain ?? "invalid",
    fallbackDomain: "kampusone.app",
  }));
  return DEFAULT_FROM_EMAIL;
}

function providerUnavailable() {
  return new AppError(503, "PROVIDER_UNAVAILABLE", "We could not send the email. Please try again shortly.");
}

export async function sendMail(env: Bindings, input: MailInput) {
  requireEmailProvider(env);
  const message = transactionalEmail(input);

  let response: Response;
  try {
    response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
        "Idempotency-Key": input.idempotencyKey,
      },
      body: JSON.stringify({
        from: resolveFromEmail(env.RESEND_FROM_EMAIL),
        to: [input.to],
        subject: copy[input.kind].subject,
        html: message.html,
        text: message.text,
        ...(env.RESEND_REPLY_TO ? { reply_to: env.RESEND_REPLY_TO } : {}),
      }),
      signal: AbortSignal.timeout(8_000),
    });
  } catch (caught) {
    const error = caught instanceof Error ? caught : new Error(String(caught));
    console.error(JSON.stringify({
      level: "error",
      event: "email.provider.request_failed",
      kind: input.kind,
      errorName: error.name,
      message: error.message,
    }));
    throw providerUnavailable();
  }

  if (!response.ok) {
    const providerRequestId = response.headers.get("x-request-id") ?? response.headers.get("cf-ray");
    const providerMessage = await response.text().catch(() => "");
    console.error(JSON.stringify({
      level: "error",
      event: "email.provider.rejected",
      kind: input.kind,
      status: response.status,
      providerRequestId,
      providerMessage: providerMessage.slice(0, 500),
    }));
    throw providerUnavailable();
  }
}

export function requireEmailProvider(
  env: Bindings,
): asserts env is Bindings & { RESEND_API_KEY: string; RESEND_FROM_EMAIL: string } {
  if (!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) {
    throw new AppError(503, "PROVIDER_UNAVAILABLE", "Email delivery is not configured yet.", {
      requirement: "RESEND_API_KEY and RESEND_FROM_EMAIL",
    });
  }
}
