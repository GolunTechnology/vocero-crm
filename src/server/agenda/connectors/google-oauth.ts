import { createHmac, timingSafeEqual } from "node:crypto";
import { getEnv } from "@/lib/env";

/**
 * Flujo OAuth 2.0 en 1 clic para Google Calendar (usa la única app OAuth del
 * servidor configurada en `GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET`).
 */

export const GOOGLE_OAUTH_SCOPES = "https://www.googleapis.com/auth/calendar";
const STATE_TTL_MS = 10 * 60_000;

export type GoogleOAuthState = {
  organizationId: string;
  userId: string;
  agendaId: string | null;
  returnTo: string;
  exp: number;
};

export function sanitizeReturnTo(value?: string | null): string {
  const trimmed = value?.trim() ?? "";
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return "/settings/calendar";
  }
  return trimmed;
}

export function googleOAuthConfig():
  | {
      configured: true;
      clientId: string;
      clientSecret: string;
      redirectUri: string;
    }
  | { configured: false; redirectUri: string } {
  const env = getEnv();
  const base = env.APP_BASE_URL.replace(/\/$/, "");
  const redirectUri = `${base}/api/settings/google/oauth/callback`;
  if (env.GOOGLE_OAUTH_CLIENT_ID && env.GOOGLE_OAUTH_CLIENT_SECRET) {
    return {
      configured: true,
      clientId: env.GOOGLE_OAUTH_CLIENT_ID,
      clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET,
      redirectUri,
    };
  }
  return { configured: false, redirectUri };
}

function hmacHex(encodedPayload: string): string {
  return createHmac("sha256", getEnv().BETTER_AUTH_SECRET)
    .update(encodedPayload)
    .digest("hex");
}

export function signGoogleOAuthState(
  input: Omit<GoogleOAuthState, "exp">,
  nowMs = Date.now()
): string {
  const payload: GoogleOAuthState = {
    organizationId: input.organizationId,
    userId: input.userId,
    agendaId: input.agendaId,
    returnTo: sanitizeReturnTo(input.returnTo),
    exp: nowMs + STATE_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url"
  );
  return `${encoded}.${hmacHex(encoded)}`;
}

export function verifyGoogleOAuthState(
  token: string | null | undefined,
  nowMs = Date.now()
): GoogleOAuthState | null {
  if (!token) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const encoded = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  if (!/^[0-9a-f]{64}$/i.test(signature)) return null;

  const expected = hmacHex(encoded);
  const sigBuf = Buffer.from(signature, "hex");
  const expBuf = Buffer.from(expected, "hex");
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as Partial<GoogleOAuthState>;
    if (
      typeof parsed.organizationId !== "string" ||
      typeof parsed.userId !== "string" ||
      typeof parsed.exp !== "number"
    ) {
      return null;
    }
    if (parsed.exp < nowMs) return null;
    return {
      organizationId: parsed.organizationId,
      userId: parsed.userId,
      agendaId: typeof parsed.agendaId === "string" ? parsed.agendaId : null,
      returnTo: sanitizeReturnTo(parsed.returnTo),
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function buildGoogleAuthUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL(getEnv().GOOGLE_AUTH_BASE_URL);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GOOGLE_OAUTH_SCOPES);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent select_account");
  url.searchParams.set("include_granted_scopes", "true");
  url.searchParams.set("state", input.state);
  return url.toString();
}

export async function exchangeGoogleAuthCode(input: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}): Promise<{ refreshToken: string; accessToken: string }> {
  const res = await fetch(`${getEnv().GOOGLE_OAUTH_BASE_URL}/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: input.code,
      client_id: input.clientId,
      client_secret: input.clientSecret,
      redirect_uri: input.redirectUri,
      grant_type: "authorization_code",
    }).toString(),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Google rechazó el código de autorización: ${detail}`);
  }

  const data = (await res.json().catch(() => null)) as {
    access_token?: string;
    refresh_token?: string;
  } | null;
  if (!data?.refresh_token) {
    throw new Error(
      "Google no devolvió un refresh token. Vuelve a intentar aceptando todos los permisos."
    );
  }
  return {
    refreshToken: data.refresh_token,
    accessToken: data.access_token ?? "",
  };
}
