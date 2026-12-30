import { createHash, randomBytes } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";

// The web host already approved in Supabase forwards these paths to fixed
// origins. Neither the provider nor the relays receive a verifier or session.
const callbacks = new Map([
  ["agents.kampusone.app", "agents"],
  ["agentinvite.kampusone.app", "agentinvite"],
  ["vendors.kampusone.app", "vendors"],
]);
const destinations = ["/exclusive", "/agents", "/agents/dashboard", "/agents/payouts"];
const cookie = "__Host-k1_google";
const options = { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/" };
const worker = (process.env.KAMPUSONE_API_ORIGIN ?? "https://platformp.divine-haze-54eb.workers.dev").replace(/\/$/, "");
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" };

function destination(value: string | null) {
  return value && destinations.includes(value) ? value : destinations[0];
}

function failure(target: string, reason: "cancelled" | "expired" | "unavailable" | "failed") {
  const params = new URLSearchParams({ google: reason });
  const response = new NextResponse(null, { status: 303, headers: { ...headers, Location: target + "?" + params } });
  response.cookies.set(cookie, "", { ...options, maxAge: 0 });
  return response;
}

export async function POST(request: NextRequest) {
  const host = request.headers.get("host")?.toLowerCase() ?? "";
  const relay = callbacks.get(host);
  const target = destination(request.nextUrl.searchParams.get("next"));
  if (!relay) return failure(target, "unavailable");
  if (request.headers.get("origin") !== "https://" + host) {
    return new Response(null, { status: 403, headers });
  }
  try {
    const config = await fetch(worker + "/v1/auth/social/config", {
      cache: "no-store", signal: AbortSignal.timeout(12000), redirect: "error",
    });
    if (!config.ok) return failure(target, "unavailable");
    const { url, providers } = await config.json();
    if (!Array.isArray(providers) || !providers.includes("google") ||
        typeof url !== "string" || !/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)) {
      return failure(target, "unavailable");
    }
    const verifier = randomBytes(48).toString("base64url");
    const authorize = new URL("/auth/v1/authorize", url);
    authorize.search = new URLSearchParams({
      provider: "google",
      redirect_to: "https://kampusone-mobile-preview.vercel.app/return/" + relay + "/auth-callback",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "s256",
    }).toString();
    const response = NextResponse.redirect(authorize, { status: 303, headers });
    response.cookies.set(cookie, verifier + ":" + target, { ...options, maxAge: 600 });
    return response;
  } catch {
    return failure(target, "unavailable");
  }
}

export async function GET(request: NextRequest) {
  const host = request.headers.get("host")?.toLowerCase() ?? "";
  const [codeVerifier, path] = (request.cookies.get(cookie)?.value ?? "").split(":");
  const target = destination(path);
  const query = request.nextUrl.searchParams;
  const authCode = query.get("code");
  if (!callbacks.has(host) || !/^[a-zA-Z0-9_-]{64}$/.test(codeVerifier)) return failure(target, "expired");
  if (query.has("error") || !authCode || authCode.length > 4096) return failure(target, "cancelled");
  try {
    const session = await fetch(worker + "/v1/auth/social/complete", {
      method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20000),
      headers: { "Content-Type": "application/json", Origin: "https://" + host },
      body: JSON.stringify({ authCode, codeVerifier, deviceLabel: "KampusOne web" }),
    });
    const cookies = session.headers.getSetCookie().filter(value =>
      /^k1_(access|refresh)=/.test(value) && /;\s*HttpOnly(?:;|$)/i.test(value) && /;\s*Secure(?:;|$)/i.test(value)
    );
    // Discard the JSON session. The web app restores from the Worker's cookies.
    await session.body?.cancel();
    if (!session.ok || !cookies.some(value => value.startsWith("k1_refresh="))) {
      return failure(target, "failed");
    }
    const response = new NextResponse(null, { status: 303, headers: { ...headers, Location: target } });
    response.cookies.set(cookie, "", { ...options, maxAge: 0 });
    for (const value of cookies) response.headers.append("Set-Cookie", value);
    return response;
  } catch {
    return failure(target, "failed");
  }
}
