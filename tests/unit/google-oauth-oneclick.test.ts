import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CALENDAR_SETTINGS } from "@/server/agenda/settings";
import {
  buildGoogleAuthUrl,
  sanitizeReturnTo,
  signGoogleOAuthState,
  verifyGoogleOAuthState,
} from "@/server/agenda/connectors/google-oauth";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  getSessionOrNull: vi.fn(),
  saveGoogleCredentials: vi.fn(),
  getAgendaByUserId: vi.fn(),
  getAgendaById: vi.fn(),
  updatedAgendaSets: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/auth/session", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/auth/session")>();
  return {
    ...original,
    requireSession: mocks.session,
    getSessionOrNull: mocks.getSessionOrNull,
  };
});

vi.mock("@/lib/db", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/db")>();
  const makeBuilder = () => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "from", "where", "limit"]) {
      b[m] = () => b;
    }
    b.update = () => ({
      set: (vals: Record<string, unknown>) => {
        mocks.updatedAgendaSets.push(vals);
        return b;
      },
    });
    b.then = (resolve: (v: unknown) => void) => resolve([]);
    return b;
  };
  return {
    ...original,
    getDb: () => makeBuilder(),
  };
});

vi.mock("@/server/agenda/connectors/google-credentials", async (importOriginal) => {
  const original = await importOriginal<
    typeof import("@/server/agenda/connectors/google-credentials")
  >();
  return {
    ...original,
    saveGoogleCredentials: mocks.saveGoogleCredentials,
  };
});

vi.mock("@/server/agenda/agendas", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/agenda/agendas")>();
  return {
    ...original,
    getAgendaByUserId: mocks.getAgendaByUserId,
    getAgendaById: mocks.getAgendaById,
  };
});

import { GET as startOAuth } from "@/app/api/settings/google/oauth/start/route";
import { GET as callbackOAuth } from "@/app/api/settings/google/oauth/callback/route";

function stubOAuthEnv() {
  vi.stubEnv("APP_BASE_URL", "https://crm.test");
  vi.stubEnv("DATABASE_URL", "postgresql://t:t@localhost:5432/t");
  vi.stubEnv("BETTER_AUTH_SECRET", "super-secret-de-prueba-hmac-123456");
  vi.stubEnv("ENCRYPTION_KEY", Buffer.alloc(32, 9).toString("base64"));
  vi.stubEnv("META_WEBHOOK_VERIFY_TOKEN", "verify-test");
  vi.stubEnv("AGENDA", "on");
  vi.stubEnv("GOOGLE_OAUTH_CLIENT_ID", "cid-app.apps.googleusercontent.com");
  vi.stubEnv("GOOGLE_OAUTH_CLIENT_SECRET", "secret-app");
  vi.stubEnv("GOOGLE_AUTH_BASE_URL", "https://auth.google.test/o/oauth2/v2/auth");
  vi.stubEnv("GOOGLE_OAUTH_BASE_URL", "https://oauth.google.test");
}

const doctorSession = {
  userId: "usr_jesus",
  organizationId: "org_1",
  role: "doctor",
  email: "jesus@clinica.test",
  name: "Dr. Jesús",
};

const agendaJesus = {
  ...DEFAULT_CALENDAR_SETTINGS,
  id: "agd_jesus",
  organizationId: "org_1",
  userId: "usr_jesus",
  name: "Dr. Jesús",
  description: null,
  color: "#d97706",
  googleCalendarId: null,
  active: true,
  isDefault: false,
  sortOrder: 0,
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-01T00:00:00.000Z",
};

describe("Slice 13 — helpers de OAuth 1 clic para Google Calendar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stubOAuthEnv();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("sanitizeReturnTo bloquea open redirects y conserva rutas internas", () => {
    expect(sanitizeReturnTo("/settings/calendar")).toBe("/settings/calendar");
    expect(sanitizeReturnTo("/doctores/dr-jesus")).toBe("/doctores/dr-jesus");
    expect(sanitizeReturnTo("//evil.com/phish")).toBe("/settings/calendar");
    expect(sanitizeReturnTo("https://evil.com/phish")).toBe("/settings/calendar");
    expect(sanitizeReturnTo("")).toBe("/settings/calendar");
  });

  it("firma, verifica, rechaza manipulación y expiración del state HMAC", () => {
    const token = signGoogleOAuthState(
      {
        organizationId: "org_1",
        userId: "usr_jesus",
        agendaId: "agd_jesus",
        returnTo: "/settings/calendar",
      },
      1_000_000
    );
    const verified = verifyGoogleOAuthState(token, 1_000_500);
    expect(verified).toMatchObject({
      organizationId: "org_1",
      userId: "usr_jesus",
      agendaId: "agd_jesus",
      returnTo: "/settings/calendar",
    });

    // Manipulado
    expect(verifyGoogleOAuthState(`${token}a`, 1_000_500)).toBeNull();
    // Expirado (+11 min)
    expect(verifyGoogleOAuthState(token, 1_000_000 + 11 * 60_000)).toBeNull();
  });

  it("buildGoogleAuthUrl incluye access_type=offline, prompt=consent select_account y redirect_uri", () => {
    const url = new URL(
      buildGoogleAuthUrl({
        clientId: "cid-app.apps.googleusercontent.com",
        redirectUri: "https://crm.test/api/settings/google/oauth/callback",
        state: "st_123",
      })
    );
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent select_account");
    expect(url.searchParams.get("redirect_uri")).toBe(
      "https://crm.test/api/settings/google/oauth/callback"
    );
    expect(url.searchParams.get("state")).toBe("st_123");
  });
});

describe("Slice 13 — rutas /api/settings/google/oauth/{start,callback}", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.updatedAgendaSets = [];
    stubOAuthEnv();
    mocks.session.mockResolvedValue(doctorSession);
    mocks.getSessionOrNull.mockResolvedValue(doctorSession);
    mocks.getAgendaByUserId.mockResolvedValue(agendaJesus);
    mocks.getAgendaById.mockResolvedValue(agendaJesus);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("start bloquea agenda ajena (403) y redirige a Google con agenda propia (302)", async () => {
    const forbidden = await startOAuth(
      new Request("https://crm.test/api/settings/google/oauth/start?agendaId=agd_otra")
    );
    expect(forbidden.status).toBe(403);

    const ok = await startOAuth(
      new Request(
        "https://crm.test/api/settings/google/oauth/start?agendaId=agd_jesus&returnTo=/settings/calendar"
      )
    );
    expect(ok.status).toBe(302);
    expect(ok.headers.get("location")).toContain("https://auth.google.test/o/oauth2/v2/auth");
  });

  it("callback rechaza state manipulado o de otro usuario", async () => {
    const bad = await callbackOAuth(
      new Request("https://crm.test/api/settings/google/oauth/callback?code=abc&state=fake.deadbeef")
    );
    expect(bad.status).toBe(302);
    expect(bad.headers.get("location")).toContain("reason=invalid_state");

    const otherUserState = signGoogleOAuthState({
      organizationId: "org_1",
      userId: "usr_otro",
      agendaId: "agd_jesus",
      returnTo: "/settings/calendar",
    });
    const wrongUser = await callbackOAuth(
      new Request(
        `https://crm.test/api/settings/google/oauth/callback?code=abc&state=${encodeURIComponent(otherUserState)}`
      )
    );
    expect(wrongUser.status).toBe(302);
    expect(wrongUser.headers.get("location")).toContain("reason=invalid_state");
    expect(mocks.saveGoogleCredentials).not.toHaveBeenCalled();
  });

  it("callback intercambia code, guarda refresh token cifrado en la agenda del doctor y activa connector='google'", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          access_token: "ya29.access",
          refresh_token: "1//refresh-jesus",
        })
      )
    );

    const state = signGoogleOAuthState({
      organizationId: "org_1",
      userId: "usr_jesus",
      agendaId: "agd_jesus",
      returnTo: "/settings/calendar",
    });
    const res = await callbackOAuth(
      new Request(
        `https://crm.test/api/settings/google/oauth/callback?code=auth_code_123&state=${encodeURIComponent(state)}`
      )
    );

    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(
      "https://crm.test/settings/calendar?google_oauth=ok"
    );
    expect(mocks.saveGoogleCredentials).toHaveBeenCalledWith({
      organizationId: "org_1",
      agendaId: "agd_jesus",
      clientId: "cid-app.apps.googleusercontent.com",
      clientSecret: "secret-app",
      refreshToken: "1//refresh-jesus",
      calendarId: "primary",
    });
    expect(mocks.updatedAgendaSets.some((s) => s.connector === "google")).toBe(true);
  });
});
