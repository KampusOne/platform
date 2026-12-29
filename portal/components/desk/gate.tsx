"use client";
import Image from "next/image";
import { useState, type FormEvent, type ReactNode } from "react";
import { usePortalAuth } from "@/components/auth-provider";
import { webAuth } from "@/lib/api";
import { DeskProvider } from "./context";
import { useLookKeeper } from "./look";
import { NoahProvider } from "./noah";
import { problem } from "./read";
import { Shell } from "./shell";
import { Button, Field, Note, Text, Toasts, Trouble } from "./ui";

/** Sign-in first, then staff access, then the dashboard. The API checks every request again. */
export function DeskGate({ children }: { children: ReactNode }) {
  const { status, restoreError, retryRestore } = usePortalAuth();
  useLookKeeper();
  if (status === "authenticated") return <DeskProvider><Toasts><NoahProvider><Shell>{children}</Shell></NoahProvider></Toasts></DeskProvider>;
  if (status === "loading") return <main className="d-door d-door--quiet" aria-busy={!restoreError}><p>{restoreError || "Opening the dashboard…"}</p>{restoreError ? <Button onClick={() => void retryRestore()}>Try again</Button> : null}</main>;
  return <SignIn />;
}
type Mode = "sign-in" | "forgot" | "reset";
const heads: Record<Mode, string> = { "sign-in": "Staff sign in", forgot: "Reset your password", reset: "Choose a new password" };
function SignIn() {
  const { start } = usePortalAuth(), [mode, setMode] = useState<Mode>("sign-in"), [email, setEmail] = useState(""), [password, setPassword] = useState(""), [code, setCode] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const address = email.trim();
      if (mode === "sign-in") start(await webAuth.login(address, password));
      else if (mode === "forgot") { await webAuth.forgotPassword(address); setMode("reset"); setPassword(""); setNotice("If that account exists, a six-digit code is on its way to the inbox."); }
      else { await webAuth.resetPassword(address, code, password); setMode("sign-in"); setPassword(""); setCode(""); setNotice("Password changed. Sign in with the new one."); }
    } catch (caught) { setError(problem(caught)); } finally { setBusy(false); }
  }
  return <main className="d-door"><section className="d-door__in" aria-labelledby="door-title"><Image src="/kampusone-horizontal-ink.png" alt="Campus One" width={176} height={43} priority /><h1 id="door-title">{heads[mode]}</h1>
    {notice ? <Note tone="good">{notice}</Note> : null}<Trouble text={error} />
    <form onSubmit={(event) => void submit(event)}><Field label="Email"><Text type="email" mode="email" complete="email" value={email} onChange={setEmail} required disabled={busy} /></Field>
      {mode === "reset" ? <Field label="Six-digit code"><Text mode="numeric" complete="one-time-code" value={code} onChange={(value) => setCode(value.replace(/\D/g, "").slice(0, 6))} required disabled={busy} /></Field> : null}
      {mode === "forgot" ? null : <Field label={mode === "reset" ? "New password" : "Password"} hint={mode === "reset" ? "At least 10 characters." : undefined}><Text type="password" complete={mode === "reset" ? "new-password" : "current-password"} value={password} onChange={setPassword} max={128} required disabled={busy} /></Field>}
      <Button type="submit" kind="main" busy={busy}>{mode === "sign-in" ? "Sign in" : mode === "forgot" ? "Send the code" : "Save the new password"}</Button></form>
    <button type="button" className="d-link" disabled={busy} onClick={() => { setMode(mode === "sign-in" ? "forgot" : "sign-in"); setError(""); setNotice(""); }}>{mode === "sign-in" ? "Forgot your password?" : "Back to sign in"}</button></section></main>;
}
