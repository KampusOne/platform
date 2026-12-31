import { AppError } from "./errors";

// Driver causes carry the trigger's plain code. Never return a SQL statement
// or bound values to the requester.
export function creatorError(error: unknown): AppError | null {
  let current = error;
  for (
    let depth = 0;
    depth < 5 && current instanceof Error;
    depth++, current = current.cause
  ) {
    if (current.message === "CREATOR_VERIFY")
      return new AppError(
        409,
        "CONFLICT",
        "You've published five items. Complete identity verification on your dashboard to publish more.",
        { reason: "VERIFY_CREATOR" },
      );
    const match =
      /^CREATOR_LIMIT_(product|lesson|resource|event|contribution|story)_(\d{1,3})$/.exec(
        current.message,
      );
    if (!match) continue;
    const [, kind, limit] = match;
    const active = kind === "event" || kind === "contribution";
    const what =
      kind === "product"
        ? "products"
        : kind === "story"
          ? "stories"
          : "teaching materials and sessions";
    return new AppError(
      409,
      "CONFLICT",
      active
        ? "Your plan allows " +
            limit +
            " active " +
            kind +
            "s. End one to keep its history and free a slot, or upgrade your plan."
        : "You can publish " +
            limit +
            " " +
            what +
            " in " +
            (kind === "story" ? "24 hours" : "seven days") +
            ". Wait for a slot to reopen or upgrade your plan.",
      { reason: "CREATOR_LIMIT", kind, limit: Number(limit) },
    );
  }
  return null;
}
