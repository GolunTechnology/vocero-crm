import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CALENDAR_SETTINGS } from "@/server/agenda/settings";
import { validateAgendaFields } from "@/server/agenda/agendas";
import { googleConnector } from "@/server/agenda/connectors/google";
import { clearGoogleTokenCache } from "@/server/agenda/connectors/google-credentials";
import { microsoftConnector } from "@/server/agenda/connectors/microsoft";
import { clearMicrosoftTokenCache } from "@/server/agenda/connectors/microsoft-credentials";

function stubEnv() {
  vi.stubEnv("APP_BASE_URL", "http://localhost:3000");
  vi.stubEnv("DATABASE_URL", "postgresql://t:t@localhost:5432/t");
  vi.stubEnv("BETTER_AUTH_SECRET", "secret-de-test-suficiente");
  vi.stubEnv("ENCRYPTION_KEY", Buffer.alloc(32, 3).toString("base64"));
  vi.stubEnv("META_WEBHOOK_VERIFY_TOKEN", "verify-test");
  vi.stubEnv("GOOGLE_OAUTH_BASE_URL", "https://oauth.google.test");
  vi.stubEnv("GOOGLE_CAL_BASE_URL", "https://cal.google.test");
  vi.stubEnv("MICROSOFT_OAUTH_BASE_URL", "https://oauth.ms.test");
  vi.stubEnv("MICROSOFT_GRAPH_BASE_URL", "https://graph.ms.test");
}

describe("Slice 14 — migración 0040_agenda_video_link y validación", () => {
  it("existe 0040_agenda_video_link.sql y está registrado en _journal.json con idx 40", () => {
    const journalPath = path.resolve(import.meta.dirname, "../../drizzle/meta/_journal.json");
    const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as {
      entries: { idx: number; tag: string }[];
    };
    expect(journal.entries.find((e) => e.idx === 40)?.tag).toBe("0040_agenda_video_link");

    const sqlPath = path.resolve(import.meta.dirname, "../../drizzle/0040_agenda_video_link.sql");
    const sql = fs.readFileSync(sqlPath, "utf8");
    expect(sql).toContain('ALTER TABLE "calendar_settings" ADD COLUMN IF NOT EXISTS "include_video_link"');
    expect(sql).toContain('ALTER TABLE "agenda" ADD COLUMN IF NOT EXISTS "include_video_link"');
  });

  it("validateAgendaFields usa true por defecto y respeta false para citas presenciales", () => {
    const def = validateAgendaFields(
      { name: "Dr. Jesús" },
      { ...DEFAULT_CALENDAR_SETTINGS, color: "#d97706", active: true, googleCalendarId: null }
    );
    expect(def.includeVideoLink).toBe(true);

    const presencial = validateAgendaFields(
      { name: "Dr. Jesús", includeVideoLink: false },
      { ...DEFAULT_CALENDAR_SETTINGS, color: "#d97706", active: true, googleCalendarId: null }
    );
    expect(presencial.includeVideoLink).toBe(false);
  });
});

describe("Slice 14 — citas presenciales sin enlace de videollamada", () => {
  beforeEach(() => {
    stubEnv();
    clearGoogleTokenCache();
    clearMicrosoftTokenCache();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("Google con includeVideoLink=false no pide Meet ni conferenceDataVersion y devuelve joinUrl=null", async () => {
    const calls: { url: string; body?: Record<string, unknown> }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const body =
          typeof init?.body === "string" && init.body.startsWith("{")
            ? (JSON.parse(init.body) as Record<string, unknown>)
            : undefined;
        calls.push({ url: String(url), body });
        if (String(url).includes("/token")) {
          return Response.json({ access_token: "g_tok", expires_in: 3600 });
        }
        return Response.json({ id: "ev_presencial" });
      })
    );

    const res = await googleConnector.createMeeting(
      {
        clientId: "cid",
        clientSecret: "sec",
        refreshToken: "ref",
        calendarId: "primary",
        status: "connected",
      },
      {
        topic: "Cita — Ana (Dr. Jesús)",
        startUtc: "2026-12-21T13:30:00.000Z",
        durationMinutes: 30,
        timezone: "America/Caracas",
        includeVideoLink: false,
      }
    );

    expect(res).toEqual({ externalId: "ev_presencial", joinUrl: null });
    const eventCalls = calls.filter((c) => !c.url.includes("/token"));
    expect(eventCalls).toHaveLength(1);
    expect(eventCalls[0]!.url).not.toContain("conferenceDataVersion");
    expect(eventCalls[0]!.body?.conferenceData).toBeUndefined();
  });

  it("Google con includeVideoLink=true conserva la creación de enlace Meet", async () => {
    const calls: { url: string; body?: Record<string, unknown> }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const body =
          typeof init?.body === "string" && init.body.startsWith("{")
            ? (JSON.parse(init.body) as Record<string, unknown>)
            : undefined;
        calls.push({ url: String(url), body });
        if (String(url).includes("/token")) {
          return Response.json({ access_token: "g_tok_2", expires_in: 3600 });
        }
        return Response.json({ id: "ev_meet", hangoutLink: "https://meet.google.com/abc-defg-hij" });
      })
    );

    const res = await googleConnector.createMeeting(
      {
        clientId: "cid",
        clientSecret: "sec",
        refreshToken: "ref",
        calendarId: "primary",
        status: "connected",
      },
      {
        topic: "Cita — Ana",
        startUtc: "2026-12-21T13:30:00.000Z",
        durationMinutes: 30,
        timezone: "America/Caracas",
        includeVideoLink: true,
      }
    );

    expect(res).toEqual({
      externalId: "ev_meet",
      joinUrl: "https://meet.google.com/abc-defg-hij",
    });
    const eventCalls = calls.filter((c) => !c.url.includes("/token"));
    expect(eventCalls[0]!.url).toContain("conferenceDataVersion=1");
    expect(eventCalls[0]!.body?.conferenceData).toBeDefined();
  });

  it("Microsoft con includeVideoLink=false omite isOnlineMeeting y devuelve joinUrl=null", async () => {
    const calls: { url: string; body?: Record<string, unknown> }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const body =
          typeof init?.body === "string" && init.body.startsWith("{")
            ? (JSON.parse(init.body) as Record<string, unknown>)
            : undefined;
        calls.push({ url: String(url), body });
        if (String(url).includes("/oauth2/v2.0/token")) {
          return Response.json({ access_token: "ms_tok", expires_in: 3600 });
        }
        return Response.json({ id: "ms_ev_presencial" });
      })
    );

    const res = await microsoftConnector.createMeeting(
      {
        tenantId: "common",
        clientId: "cid",
        clientSecret: "sec",
        refreshToken: "ref",
        calendarId: "primary",
        status: "connected",
      },
      {
        topic: "Cita — Ana",
        startUtc: "2026-12-21T13:30:00.000Z",
        durationMinutes: 30,
        timezone: "America/Caracas",
        includeVideoLink: false,
      }
    );

    expect(res).toEqual({ externalId: "ms_ev_presencial", joinUrl: null });
    const eventCalls = calls.filter((c) => !c.url.includes("/token"));
    expect(eventCalls).toHaveLength(1);
    expect(eventCalls[0]!.body?.isOnlineMeeting).toBeUndefined();
  });
});
