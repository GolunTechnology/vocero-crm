import { and, eq } from "drizzle-orm";
import { getSessionOrNull } from "@/lib/auth/session";
import { getDb, schema } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { agendaDisabledResponse, agendaEnabled } from "@/server/agenda/flag";
import { saveGoogleCredentials } from "@/server/agenda/connectors/google-credentials";
import {
  exchangeGoogleAuthCode,
  googleOAuthConfig,
  verifyGoogleOAuthState,
} from "@/server/agenda/connectors/google-oauth";
import { resolveCredentialScope } from "@/server/auth/doctor";

export const dynamic = "force-dynamic";

function redirectWithStatus(
  baseAppUrl: string,
  path: string,
  params: Record<string, string>
): Response {
  const url = new URL(path, baseAppUrl.replace(/\/$/, "") + "/");
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }
  return Response.redirect(url.toString(), 302);
}

/** Recibe el retorno de Google OAuth y guarda el refresh token cifrado. */
export async function GET(req: Request): Promise<Response> {
  if (!agendaEnabled()) return agendaDisabledResponse();

  const baseAppUrl = getEnv().APP_BASE_URL;
  const session = await getSessionOrNull();
  if (!session) {
    return Response.redirect(`${baseAppUrl.replace(/\/$/, "")}/login`, 302);
  }

  const reqUrl = new URL(req.url);
  const stateParam = reqUrl.searchParams.get("state");
  const code = reqUrl.searchParams.get("code");
  const oauthError = reqUrl.searchParams.get("error");

  const parsed = verifyGoogleOAuthState(stateParam);
  if (
    !parsed ||
    parsed.userId !== session.userId ||
    parsed.organizationId !== session.organizationId
  ) {
    return redirectWithStatus(baseAppUrl, "/settings/calendar", {
      google_oauth: "error",
      reason: "invalid_state",
    });
  }

  if (oauthError || !code) {
    return redirectWithStatus(baseAppUrl, parsed.returnTo, {
      google_oauth: "error",
      reason: "cancelled",
    });
  }

  const scope = await resolveCredentialScope(session, parsed.agendaId);
  if (!scope.ok) {
    return redirectWithStatus(baseAppUrl, parsed.returnTo, {
      google_oauth: "error",
      reason: "forbidden",
    });
  }

  const cfg = googleOAuthConfig();
  if (!cfg.configured) {
    return redirectWithStatus(baseAppUrl, parsed.returnTo, {
      google_oauth: "error",
      reason: "unconfigured",
    });
  }

  try {
    const tokens = await exchangeGoogleAuthCode({
      code,
      clientId: cfg.clientId,
      clientSecret: cfg.clientSecret,
      redirectUri: cfg.redirectUri,
    });

    await saveGoogleCredentials({
      organizationId: session.organizationId,
      agendaId: scope.agendaId,
      clientId: cfg.clientId,
      clientSecret: cfg.clientSecret,
      refreshToken: tokens.refreshToken,
      calendarId: "primary",
    });

    if (scope.agendaId) {
      await getDb()
        .update(schema.agenda)
        .set({ connector: "google", updatedAt: new Date() })
        .where(
          and(
            eq(schema.agenda.organizationId, session.organizationId),
            eq(schema.agenda.id, scope.agendaId)
          )
        );
    }

    return redirectWithStatus(baseAppUrl, parsed.returnTo, {
      google_oauth: "ok",
    });
  } catch (err) {
    console.warn("[google-oauth] error intercambiando código:", err);
    return redirectWithStatus(baseAppUrl, parsed.returnTo, {
      google_oauth: "error",
      reason: "exchange_failed",
    });
  }
}
