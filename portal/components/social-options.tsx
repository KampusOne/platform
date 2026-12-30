"use client";
import Image from "next/image";
import { useEffect, useState } from "react";
import styles from "./social-options.module.css";

export function googleError(code: string | null) {
  switch (code) {
    case "cancelled": return "Google sign in was cancelled. Try again or continue with email.";
    case "expired": return "This sign in link has expired. Start again in the same browser.";
    case "unavailable": return "Google sign in is unavailable here. Continue with email or try again on kampusone.app.";
    case "failed": return "Google could not finish signing you in. Please try again or use email.";
    default: return "";
  }
}

export function SocialOptions({ target, disabled }: { target: string; disabled: boolean }) {
  const [opening, setOpening] = useState(false);
  useEffect(() => {
    const reset = () => setOpening(false);
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);
  return (
    <form className={styles.social} method="post" action={"/auth-callback?next=" + encodeURIComponent(target)}
      aria-label="Other ways to sign in" onSubmit={() => setOpening(true)}>
      <button type="submit" disabled={disabled || opening}>
        <Image src="/brand/google-g.png" alt="" width={20} height={20} unoptimized />
        {opening ? "Opening Google…" : "Continue with Google"}
      </button>
      <button type="button" disabled>
        <svg aria-hidden="true" width="19" height="22" viewBox="0 0 24 24" fill="currentColor">
          <path d="M17.05 12.54c-.03-3.01 2.46-4.48 2.58-4.55a5.55 5.55 0 0 0-4.38-2.37c-1.87-.19-3.62 1.1-4.57 1.1-.94 0-2.33-1.08-3.87-1.05A5.74 5.74 0 0 0 1.97 8.6c-2.07 3.59-.53 8.91 1.49 11.82.99 1.43 2.16 3.03 3.7 2.97 1.49-.06 2.06-.96 3.87-.96s2.32.96 3.9.93c1.6-.03 2.61-1.45 3.59-2.89a13 13 0 0 0 1.62-3.33 5.17 5.17 0 0 1-3.09-4.6ZM14.07 3.65A5.19 5.19 0 0 0 15.29 0a5.22 5.22 0 0 0-3.43 1.73 4.96 4.96 0 0 0-1.25 3.55 4.33 4.33 0 0 0 3.46-1.63Z" />
        </svg>
        Continue with Apple <small>Pending</small>
      </button>
      <span>or</span>
    </form>
  );
}
