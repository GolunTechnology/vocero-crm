import { apiError, withAuth } from "@/lib/api";
import { agendaDisabledResponse, agendaEnabled } from "@/server/agenda/flag";
import {
  buildGoogleAuthUrl,
  googleOAuthConfig,
  sanitizeReturnTo,
  signGoogleOAuthState,
} from "@/server/agenda/connectors/google-oauth";
import { resolveCredentialScope } from "@/server/auth/doctor";

export const dynamic = "force-dynamic";

/** Inicia el flujo OAuth 2.0 de 1 clic para conectar Google Calendar. */
export const GET = withAuth(async (session, req: Request) => {
  if (!agendaEnabled()) return agendaDisabledResponse();

  const cfg = googleOAuthConfig();
  if (!cfg.configured) {
    return apiError(
      503,
      "google_oauth_unconfigured",
      "La app de Google OAuth no está configurada en el servidor"
    );
  }

  const url = new URL(req.url);
  const scope = await resolveCredentialScope(
    session,
    url.searchParams.get("agendaId")
  );
  if (!scope.ok) return scope.response;

  const returnTo = sanitizeReturnTo(url.searchParams.get("returnTo"));
  const state = signGoogleOAuthState({
    organizationId: session.organizationId,
    userId: session.userId,
    agendaId: scope.agendaId,
    returnTo,
  });

  const authUrl = buildGoogleAuthUrl({
    clientId: cfg.clientId,
    redirectUri: cfg.redirectUri,
    state,
  });

  return Response.redirect(authUrl, 302);
});
