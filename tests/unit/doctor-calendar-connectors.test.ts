import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encryptSecret } from "@/lib/crypto";
import { CONNECTOR_META, CONNECTOR_ORDER } from "@/lib/agenda-connectors";
import { DEFAULT_CALENDAR_SETTINGS } from "@/server/agenda/settings";
import {
  clearMicrosoftBusyCache,
  getMicrosoftBusyIntervals,
  microsoftConnector,
  microsoftEventsToBusySlots,
} from "@/server/agenda/connectors/microsoft";
import { clearMicrosoftTokenCache } from "@/server/agenda/connectors/microsoft-credentials";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  dbQueue: [] as unknown[][],
  getAgendaByUserId: vi.fn(),
  getAgendaById: vi.fn(),
}));

vi.mock("@/lib/auth/session", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/auth/session")>();
  return {
    ...original,
    requireSession: mocks.session,
  };
});

vi.mock("@/lib/db", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/db")>();
  const makeBuilder = () => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "from", "where", "limit", "orderBy", "returning"]) {
      b[m] = () => b;
    }
    b.insert = () => ({ values: () => b });
    b.update = () => ({ set: () => b });
    b.delete = () => b;
    b.then = (resolve: (v: unknown) => void) => resolve(mocks.dbQueue.shift() ?? []);
    return b;
  };
  return {
    ...original,
    getDb: () => makeBuilder(),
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

import { bindConnector } from "@/server/agenda/connectors";
import { getGoogleCredentials } from "@/server/agenda/connectors/google-credentials";
import { GET as getGoogleSettings, PUT as putGoogleSettings } from "@/app/api/settings/google/route";
import { GET as getMsSettings, PUT as putMsSettings } from "@/app/api/settings/microsoft/route";
import { GET as getZoomSettings } from "@/app/api/settings/zoom/route";

function stubEnv() {
  vi.stubEnv("APP_BASE_URL", "http://localhost:3000");
  vi.stubEnv("DATABASE_URL", "postgresql://t:t@localhost:5432/t");
  vi.stubEnv("BETTER_AUTH_SECRET", "secret-de-test-suficiente");
  vi.stubEnv("ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
  vi.stubEnv("META_WEBHOOK_VERIFY_TOKEN", "verify-test");
  vi.stubEnv("AGENDA", "on");
  vi.stubEnv("MICROSOFT_OAUTH_BASE_URL", "https://ms-oauth.test");
  vi.stubEnv("MICROSOFT_GRAPH_BASE_URL", "https://ms-graph.test");
}

function encryptedGoogleRow(over: { agendaId: string | null; clientId: string; calendarId?: string }) {
  const sec = encryptSecret("g-secret");
  const ref = encryptSecret("g-refresh");
  return {
    id: `gcred_${over.agendaId ?? "global"}`,
    organizationId: "org_1",
    agendaId: over.agendaId,
    clientId: over.clientId,
    clientSecretCipher: sec.cipher,
    clientSecretIv: sec.iv,
    clientSecretTag: sec.tag,
    refreshTokenCipher: ref.cipher,
    refreshTokenIv: ref.iv,
    refreshTokenTag: ref.tag,
    calendarId: over.calendarId ?? "primary",
    status: "connected" as const,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function encryptedMsRow(over: { agendaId: string | null; clientId: string; tenantId?: string }) {
  const sec = encryptSecret("ms-secret");
  const ref = encryptSecret("ms-refresh");
  return {
    id: `mcred_${over.agendaId ?? "global"}`,
    organizationId: "org_1",
    agendaId: over.agendaId,
    tenantId: over.tenantId ?? "common",
    clientId: over.clientId,
    clientSecretCipher: sec.cipher,
    clientSecretIv: sec.iv,
    clientSecretTag: sec.tag,
    refreshTokenCipher: ref.cipher,
    refreshTokenIv: ref.iv,
    refreshTokenTag: ref.tag,
    calendarId: "primary",
    status: "connected" as const,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

describe("Slice 10 — migración 0039_doctor_calendar_credentials", () => {
  it("registra idx 39 en _journal.json y define agenda_id + microsoft_credentials", () => {
    const journalPath = path.resolve(import.meta.dirname, "../../drizzle/meta/_journal.json");
    const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as {
      entries: { idx: number; tag: string }[];
    };
    const entry = journal.entries.find((e) => e.idx === 39);
    expect(entry?.tag).toBe("0039_doctor_calendar_credentials");

    const sqlPath = path.resolve(
      import.meta.dirname,
      "../../drizzle/0039_doctor_calendar_credentials.sql"
    );
    const sql = fs.readFileSync(sqlPath, "utf8");
    expect(sql).toContain("zoom_credentials_org_agenda_uq");
    expect(sql).toContain("google_credentials_org_agenda_uq");
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "microsoft_credentials"');
  });

  it("expone microsoft en el catálogo de conectores", () => {
    expect(CONNECTOR_ORDER).toContain("microsoft");
    expect(CONNECTOR_META.microsoft.external).toBe(true);
    expect(CONNECTOR_META.microsoft.writesCalendarEvent).toBe(true);
  });
});

describe("Slice 10 — conector Microsoft 365 / Outlook", () => {
  const creds = {
    tenantId: "common",
    clientId: "ms-cid",
    clientSecret: "ms-secret",
    refreshToken: "ms-refresh",
    calendarId: "primary",
    status: "connected" as const,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    clearMicrosoftTokenCache();
    clearMicrosoftBusyCache();
    stubEnv();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("createMeeting crea evento con Teams, y si cuenta personal responde 400 reintenta sin isOnlineMeeting", async () => {
    const calls: { url: string; body?: Record<string, unknown> }[] = [];
    let eventAttempt = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const parsedBody =
          typeof init?.body === "string" && init.body.startsWith("{")
            ? (JSON.parse(init.body) as Record<string, unknown>)
            : undefined;
        calls.push({ url: String(url), body: parsedBody });

        if (String(url).includes("/oauth2/v2.0/token")) {
          return Response.json({ access_token: "ms-tok-1", expires_in: 3600 });
        }
        eventAttempt += 1;
        if (eventAttempt === 1) {
          return Response.json({ id: "ev_teams", onlineMeeting: { joinUrl: "https://teams.test/m/1" } });
        }
        if (eventAttempt === 2) {
          return new Response("Personal account no Teams", { status: 400 });
        }
        return Response.json({ id: "ev_personal" });
      })
    );

    const res1 = await microsoftConnector.createMeeting(creds, {
      topic: "Cita — Ana (Ortodoncia)",
      startUtc: "2026-10-05T14:00:00.000Z",
      durationMinutes: 30,
      timezone: "America/Caracas",
    });
    expect(res1).toEqual({ externalId: "ev_teams", joinUrl: "https://teams.test/m/1" });

    // Reutiliza token cacheado en el siguiente createMeeting y cae al fallback sin Teams
    const res2 = await microsoftConnector.createMeeting(creds, {
      topic: "Cita — Luis",
      startUtc: "2026-10-05T15:00:00.000Z",
      durationMinutes: 30,
      timezone: "America/Caracas",
    });
    expect(res2).toEqual({ externalId: "ev_personal", joinUrl: null });
    expect(calls.filter((c) => c.url.includes("/token"))).toHaveLength(1);
    expect(calls.at(-1)?.body?.isOnlineMeeting).toBeUndefined();
  });

  it("updateMeeting, deleteMeeting (404 idempotente) y testConnection funcionan por REST", async () => {
    const methods: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        methods.push(`${init?.method ?? "GET"} ${String(url)}`);
        if (String(url).includes("/oauth2/v2.0/token")) {
          return Response.json({ access_token: "ms-tok-2", expires_in: 3600 });
        }
        if (init?.method === "DELETE") {
          return new Response(null, { status: 404 });
        }
        return Response.json({ value: [] });
      })
    );

    await microsoftConnector.updateMeeting(creds, "ev_1", {
      startUtc: "2026-10-06T14:00:00.000Z",
      durationMinutes: 45,
      timezone: "UTC",
    });
    await expect(microsoftConnector.deleteMeeting(creds, "ev_1")).resolves.toBeUndefined();
    const testRes = await microsoftConnector.testConnection(creds);
    expect(testRes).toEqual({ ok: true, detail: "primary" });
    expect(methods.some((m) => m.startsWith("PATCH https://ms-graph.test/me/events/ev_1"))).toBe(true);
    expect(methods.some((m) => m.startsWith("DELETE https://ms-graph.test/me/events/ev_1"))).toBe(true);
  });

  it("microsoftEventsToBusySlots y getMicrosoftBusyIntervals filtran libres/cancelados/excluido", async () => {
    const slots = microsoftEventsToBusySlots(
      [
        {
          id: "busy_1",
          showAs: "busy",
          isCancelled: false,
          start: { dateTime: "2026-10-05T14:00:00.0000000" },
          end: { dateTime: "2026-10-05T15:00:00.0000000" },
        },
        {
          id: "free_1",
          showAs: "free",
          start: { dateTime: "2026-10-05T16:00:00Z" },
          end: { dateTime: "2026-10-05T17:00:00Z" },
        },
        {
          id: "self_1",
          showAs: "busy",
          start: { dateTime: "2026-10-05T18:00:00Z" },
          end: { dateTime: "2026-10-05T19:00:00Z" },
        },
      ],
      "self_1"
    );
    expect(slots).toEqual([
      { startUtc: "2026-10-05T14:00:00.000Z", endUtc: "2026-10-05T15:00:00.000Z" },
    ]);

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).includes("/oauth2/v2.0/token")) {
          return Response.json({ access_token: "ms-tok-3", expires_in: 3600 });
        }
        return Response.json({
          value: [
            {
              id: "busy_2",
              showAs: "busy",
              start: { dateTime: "2026-10-05T13:00:00Z" },
              end: { dateTime: "2026-10-05T13:30:00Z" },
            },
          ],
        });
      })
    );
    const live = await getMicrosoftBusyIntervals(creds, {
      fromUtc: new Date("2026-10-05T00:00:00Z"),
      toUtc: new Date("2026-10-06T00:00:00Z"),
    });
    expect(live).toHaveLength(1);
  });
});

describe("Slice 10 — resolución por doctor con fallback y aislamiento de endpoints", () => {
  const doctorSession = {
    userId: "usr_luis",
    organizationId: "org_1",
    role: "doctor",
    email: "luis@clinica.test",
    name: "Dr. Luis",
  };
  const agendaLuis = {
    ...DEFAULT_CALENDAR_SETTINGS,
    id: "agd_luis",
    organizationId: "org_1",
    userId: "usr_luis",
    name: "Dr. Luis",
    description: null,
    color: "#2563eb",
    googleCalendarId: null,
    active: true,
    isDefault: false,
    sortOrder: 0,
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.dbQueue = [];
    stubEnv();
    mocks.session.mockResolvedValue(doctorSession);
    mocks.getAgendaByUserId.mockResolvedValue(agendaLuis);
    mocks.getAgendaById.mockResolvedValue(agendaLuis);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("getGoogleCredentials y bindConnector priorizan credencial del doctor y caen a la clínica si no tiene", async () => {
    // Caso 1: doctor tiene su propia credencial de Google
    mocks.dbQueue = [[encryptedGoogleRow({ agendaId: "agd_luis", clientId: "cid_luis" })]];
    const own = await getGoogleCredentials("org_1", { agendaId: "agd_luis" });
    expect(own?.clientId).toBe("cid_luis");

    // Caso 2: doctor sin credencial propia -> fallback a global de la clínica
    mocks.dbQueue = [
      [],
      [encryptedGoogleRow({ agendaId: null, clientId: "cid_clinica", calendarId: "clinica@cal" })],
    ];
    const fallback = await getGoogleCredentials("org_1", { agendaId: "agd_maria" });
    expect(fallback?.clientId).toBe("cid_clinica");

    // Caso 3: bindConnector("microsoft", ...) resuelve credencial propia del doctor
    mocks.dbQueue = [[encryptedMsRow({ agendaId: "agd_luis", clientId: "ms_luis" })]];
    const bound = await bindConnector("org_1", "microsoft", DEFAULT_CALENDAR_SETTINGS, {
      agendaId: "agd_luis",
    });
    expect(bound.id).toBe("microsoft");
  });

  it("GET /api/settings/{google,microsoft,zoom} para doctor oculta secretos de la clínica e informa inherited: true", async () => {
    // Doctor sin credenciales propias pero clínica con Google conectado
    mocks.dbQueue = [[], [encryptedGoogleRow({ agendaId: null, clientId: "cid_clinica" })]];
    const res = await getGoogleSettings(
      new Request("http://localhost/api/settings/google")
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      connection: unknown;
      inherited?: boolean;
    };
    expect(body).toEqual({
      connection: null,
      inherited: true,
      oauthAvailable: false,
    });

    // Doctor con credenciales propias de Microsoft -> las ve sin secretos en claro
    mocks.dbQueue = [[encryptedMsRow({ agendaId: "agd_luis", clientId: "ms_luis" })]];
    const msRes = await getMsSettings(
      new Request("http://localhost/api/settings/microsoft?agendaId=agd_luis")
    );
    expect(msRes.status).toBe(200);
    const msBody = (await msRes.json()) as {
      connection: { fields: { clientId: string }; secretLast4: string };
      inherited?: boolean;
    };
    expect(msBody.connection.fields.clientId).toBe("ms_luis");
    expect(msBody.connection.secretLast4).toBe("cret");
    expect(msBody.inherited).toBe(false);
  });

  it("doctor recibe 403 si intenta leer/guardar credenciales de otro calendario o si no tiene agenda", async () => {
    const otherGet = await getZoomSettings(
      new Request("http://localhost/api/settings/zoom?agendaId=agd_maria")
    );
    expect(otherGet.status).toBe(403);

    const otherPut = await putGoogleSettings(
      new Request("http://localhost/api/settings/google", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          agendaId: "agd_maria",
          clientId: "x",
          clientSecret: "y",
          refreshToken: "z",
        }),
      })
    );
    expect(otherPut.status).toBe(403);

    mocks.getAgendaByUserId.mockResolvedValue(null);
    const noAgendaPut = await putMsSettings(
      new Request("http://localhost/api/settings/microsoft", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          clientId: "x",
          clientSecret: "y",
          refreshToken: "z",
        }),
      })
    );
    expect(noAgendaPut.status).toBe(403);
  });
});
