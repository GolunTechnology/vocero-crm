import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { schema } from "@/lib/db";
import { renderKb } from "@/server/ai/prompts";
import { serializeBotProfile } from "@/server/bot/profile";
import { DEFAULT_CALENDAR_SETTINGS } from "@/server/agenda/settings";

const mocks = vi.hoisted(() => ({
  queue: [] as unknown[][],
  insertedValues: [] as Record<string, unknown>[],
  updatedSets: [] as Record<string, unknown>[],
  deletedCount: 0,
  resolveDoctorAgenda: vi.fn(),
  getAgendaById: vi.fn(),
  listAgendas: vi.fn(),
}));

vi.mock("@/lib/db", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/db")>();
  const makeBuilder = () => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "from", "where", "orderBy", "limit", "returning"]) {
      b[m] = () => b;
    }
    b.insert = () => ({
      values: (vals: Record<string, unknown>) => {
        mocks.insertedValues.push(vals);
        return b;
      },
    });
    b.update = () => ({
      set: (vals: Record<string, unknown>) => {
        mocks.updatedSets.push(vals);
        return b;
      },
    });
    b.delete = () => {
      mocks.deletedCount += 1;
      return b;
    };
    b.then = (resolve: (v: unknown) => void) => resolve(mocks.queue.shift() ?? []);
    return b;
  };
  return {
    ...original,
    getDb: () => makeBuilder(),
  };
});

vi.mock("@/server/auth/doctor", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/auth/doctor")>();
  return {
    ...original,
    resolveDoctorAgenda: mocks.resolveDoctorAgenda,
  };
});

vi.mock("@/server/agenda/agendas", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/agenda/agendas")>();
  return {
    ...original,
    getAgendaById: mocks.getAgendaById,
    listAgendas: mocks.listAgendas,
  };
});

import * as kbHttp from "@/server/http/kb";
import * as kbEntryHttp from "@/server/http/kb-entry";
import * as agentProfileHttp from "@/server/http/agent-profile";

type KbEntry = typeof schema.kbEntry.$inferSelect;
type AgentProfile = typeof schema.agentProfile.$inferSelect;

function makeEntry(over: Partial<KbEntry> = {}): KbEntry {
  return {
    id: "kb_1",
    organizationId: "org_1",
    agendaId: null,
    kind: "qa",
    question: "¿Horario?",
    answer: "Lunes a viernes 9-18.",
    content: null,
    createdAt: new Date("2026-10-01T10:00:00Z"),
    updatedAt: new Date("2026-10-01T10:00:00Z"),
    ...over,
  };
}

function makeAgenda(id: string, name: string, description: string | null = null) {
  return {
    ...DEFAULT_CALENDAR_SETTINGS,
    id,
    organizationId: "org_1",
    name,
    description,
    color: "#2563eb",
    googleCalendarId: null,
    userId: `usr_${id}`,
    active: true,
    isDefault: false,
    sortOrder: 0,
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
  };
}

const doctorSession = {
  userId: "usr_luis",
  organizationId: "org_1",
  role: "doctor",
  email: "luis@clinica.test",
  name: "Dr. Luis",
};

const staffSession = {
  userId: "usr_owner",
  organizationId: "org_1",
  role: "owner",
  email: "owner@clinica.test",
  name: "Dueña",
};

describe("Slice 8 — migración 0038_kb_agenda_id", () => {
  it("existe el SQL idempotente y está registrado en _journal.json con idx 38", () => {
    const sqlPath = path.resolve(process.cwd(), "drizzle/0038_kb_agenda_id.sql");
    expect(existsSync(sqlPath)).toBe(true);
    const sqlText = readFileSync(sqlPath, "utf8");
    expect(sqlText).toContain('ALTER TABLE "kb_entry" ADD COLUMN IF NOT EXISTS "agenda_id"');
    expect(sqlText).toContain("kb_org_agenda_idx");

    const journal = JSON.parse(
      readFileSync(path.resolve(process.cwd(), "drizzle/meta/_journal.json"), "utf8")
    ) as { entries: Array<{ idx: number; tag: string }> };
    const entry = journal.entries.find((e) => e.idx === 38);
    expect(entry?.tag).toBe("0038_kb_agenda_id");
  });
});

describe("Slice 8 — renderKb y serializeBotProfile agrupado por especialista", () => {
  it("KB vacío devuelve '(knowledge base vacío)'", () => {
    expect(renderKb([])).toBe("(knowledge base vacío)");
  });

  it("solo entradas generales mantiene el formato clásico sin encabezados ##", () => {
    const out = renderKb(
      [
        makeEntry({ question: "¿Dirección?", answer: "Av. Central 123." }),
        makeEntry({ kind: "block", question: null, answer: null, content: "Aceptamos tarjetas." }),
      ],
      [{ id: "agd_1", name: "Dr. Luis", description: "Odontopediatría" }]
    );
    expect(out).toBe("P: ¿Dirección?\nR: Av. Central 123.\n\nAceptamos tarjetas.");
    expect(out).not.toContain("## ");
  });

  it("entradas mixtas agrupan primero la clínica general y luego cada especialista en orden", () => {
    const out = renderKb(
      [
        makeEntry({ id: "k2", agendaId: "agd_maria", question: "¿Brackets?", answer: "Desde $50/mes." }),
        makeEntry({ id: "k1", agendaId: null, question: "¿Estacionamiento?", answer: "Gratis." }),
        makeEntry({ id: "k3", agendaId: "agd_luis", kind: "block", question: null, answer: null, content: "Atiende niños desde 2 años." }),
      ],
      [
        { id: "agd_luis", name: "Dr. Luis", description: "Odontopediatría" },
        { id: "agd_maria", name: "Dra. María", description: "Ortodoncia" },
      ]
    );
    expect(out).toBe(
      [
        "## Información general de la clínica\nP: ¿Estacionamiento?\nR: Gratis.",
        "## Dr. Luis (Odontopediatría)\nAtiende niños desde 2 años.",
        "## Dra. María (Ortodoncia)\nP: ¿Brackets?\nR: Desde $50/mes.",
      ].join("\n\n")
    );
  });

  it("solo entradas de doctores omite sección general vacía y tolera agenda desconocida", () => {
    const out = renderKb(
      [makeEntry({ agendaId: "agd_x", question: "¿Implante?", answer: "Evaluación previa." })],
      []
    );
    expect(out).toBe("## Especialista\nP: ¿Implante?\nR: Evaluación previa.");
  });

  it("serializeBotProfile propaga las agendas hacia renderKb", () => {
    const profile: AgentProfile = {
      id: "ap_1",
      organizationId: "org_1",
      enabled: true,
      name: "Nea",
      tone: null,
      instructions: null,
      escalationRules: null,
      greeting: null,
      reactivateAfterHours: null,
      role: "calificador",
      tools: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const out = serializeBotProfile(
      profile,
      [makeEntry({ agendaId: "agd_1", question: "¿Primera visita?", answer: "Con juego previo." })],
      null,
      [{ id: "agd_1", name: "Dr. Luis", description: "Odontopediatría" }]
    );
    expect(out.kb).toBe("## Dr. Luis (Odontopediatría)\nP: ¿Primera visita?\nR: Con juego previo.");
  });
});

describe("Slice 8 — aislamiento en /api/kb, /api/kb/[id] y /api/agent/profile", () => {
  beforeEach(() => {
    mocks.queue = [];
    mocks.insertedValues = [];
    mocks.updatedSets = [];
    mocks.deletedCount = 0;
    mocks.resolveDoctorAgenda.mockReset();
    mocks.getAgendaById.mockReset();
    mocks.listAgendas.mockReset();
  });

  it("doctor GET /api/kb sin calendario asignado devuelve lista vacía sin consultar DB", async () => {
    mocks.resolveDoctorAgenda.mockResolvedValue(null);
    const res = await kbHttp.GET(doctorSession, new Request("http://localhost/api/kb"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ entries: [] });
  });

  it("doctor POST /api/kb sin calendario devuelve 403 no_agenda", async () => {
    mocks.resolveDoctorAgenda.mockResolvedValue(null);
    const res = await kbHttp.POST(
      doctorSession,
      new Request("http://localhost/api/kb", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "qa", question: "P", answer: "R" }),
      })
    );
    expect(res.status).toBe(403);
    const json = (await res.json()) as { error?: { code?: string } };
    expect(json.error?.code).toBe("no_agenda");
  });

  it("doctor POST /api/kb fuerza su propio agendaId e ignora el enviado por el cliente", async () => {
    mocks.resolveDoctorAgenda.mockResolvedValue(makeAgenda("agd_luis", "Dr. Luis"));
    const created = makeEntry({ id: "kb_new", agendaId: "agd_luis" });
    mocks.queue = [[created]];

    const res = await kbHttp.POST(
      doctorSession,
      new Request("http://localhost/api/kb", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "qa",
          question: "¿Edad mínima?",
          answer: "Desde 1 año.",
          agendaId: "agd_maria",
        }),
      })
    );

    expect(res.status).toBe(201);
    expect(mocks.insertedValues[0]?.agendaId).toBe("agd_luis");
  });

  it("staff POST /api/kb valida que agendaId pertenezca a la organización", async () => {
    mocks.getAgendaById.mockResolvedValue(null);
    const res = await kbHttp.POST(
      staffSession,
      new Request("http://localhost/api/kb", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "block",
          content: "Texto",
          agendaId: "agd_ajena",
        }),
      })
    );
    expect(res.status).toBe(404);
    expect(mocks.insertedValues).toHaveLength(0);
  });

  it("doctor PATCH /api/kb/[id] devuelve 403 si la entrada es general o de otro doctor", async () => {
    mocks.resolveDoctorAgenda.mockResolvedValue(makeAgenda("agd_luis", "Dr. Luis"));
    mocks.queue = [[makeEntry({ id: "kb_gen", agendaId: null })]];

    const resGeneral = await kbEntryHttp.PATCH(
      doctorSession,
      new Request("http://localhost/api/kb/kb_gen", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ answer: "Hack" }),
      }),
      { params: Promise.resolve({ id: "kb_gen" }) }
    );
    expect(resGeneral.status).toBe(403);
    expect(mocks.updatedSets).toHaveLength(0);

    mocks.queue = [[makeEntry({ id: "kb_maria", agendaId: "agd_maria" })]];
    const resOther = await kbEntryHttp.DELETE(
      doctorSession,
      new Request("http://localhost/api/kb/kb_maria", { method: "DELETE" }),
      { params: Promise.resolve({ id: "kb_maria" }) }
    );
    expect(resOther.status).toBe(403);
    expect(mocks.deletedCount).toBe(0);
  });

  it("doctor PATCH /api/kb/[id] sobre su propia entrada actualiza el texto pero no reasigna agendaId", async () => {
    mocks.resolveDoctorAgenda.mockResolvedValue(makeAgenda("agd_luis", "Dr. Luis"));
    const own = makeEntry({ id: "kb_own", agendaId: "agd_luis" });
    mocks.queue = [[own], [{ ...own, answer: "Actualizado" }]];

    const res = await kbEntryHttp.PATCH(
      doctorSession,
      new Request("http://localhost/api/kb/kb_own", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ answer: "Actualizado", agendaId: "agd_maria" }),
      }),
      { params: Promise.resolve({ id: "kb_own" }) }
    );
    expect(res.status).toBe(200);
    expect(mocks.updatedSets[0]?.answer).toBe("Actualizado");
    expect("agendaId" in (mocks.updatedSets[0] ?? {})).toBe(false);
  });

  it("/api/agent/profile GET y PUT devuelven 403 para el rol doctor", async () => {
    const getRes = await agentProfileHttp.GET(doctorSession);
    expect(getRes.status).toBe(403);

    const putRes = await agentProfileHttp.PUT(
      doctorSession,
      new Request("http://localhost/api/agent/profile", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: false }),
      })
    );
    expect(putRes.status).toBe(403);
  });
});
