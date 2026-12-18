import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { canConfigure, isDoctor, isStaff, roleLabel } from "@/lib/auth/roles";
import { appNavGroups, settingsSections } from "@/lib/nav";
import { forbidDoctor } from "@/server/auth/doctor";

const agendaMocks = vi.hoisted(() => ({
  getAgendaById: vi.fn(),
  getAgendaByUserId: vi.fn(),
  listAgendas: vi.fn(),
  updateAgenda: vi.fn(),
  createAgenda: vi.fn(),
  deleteAgenda: vi.fn(),
}));

vi.mock("@/server/agenda/agendas", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/agenda/agendas")>();
  return {
    ...actual,
    getAgendaById: agendaMocks.getAgendaById,
    getAgendaByUserId: agendaMocks.getAgendaByUserId,
    listAgendas: agendaMocks.listAgendas,
    updateAgenda: agendaMocks.updateAgenda,
    createAgenda: agendaMocks.createAgenda,
    deleteAgenda: agendaMocks.deleteAgenda,
  };
});

import * as agendasHttp from "@/server/http/calendar-agendas";

describe("Slice 6: migración 0037_agenda_user_id", () => {
  it("registra idx 37 en _journal.json y define user_id + agenda_org_user_uq", () => {
    const journalPath = path.resolve(
      import.meta.dirname,
      "../../drizzle/meta/_journal.json"
    );
    const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as {
      entries: { idx: number; tag: string }[];
    };
    const entry = journal.entries.find((e) => e.idx === 37);
    expect(entry?.tag).toBe("0037_agenda_user_id");

    const sqlPath = path.resolve(
      import.meta.dirname,
      "../../drizzle/0037_agenda_user_id.sql"
    );
    const sql = fs.readFileSync(sqlPath, "utf8");
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS "user_id"');
    expect(sql).toContain("agenda_org_user_uq");
  });
});

describe("Slice 6: roles, navegación y permisos de doctor", () => {
  it("distingue correctamente doctor de staff y owner", () => {
    expect(isDoctor("doctor")).toBe(true);
    expect(isDoctor("member")).toBe(false);
    expect(isDoctor("owner")).toBe(false);

    expect(isStaff("owner")).toBe(true);
    expect(isStaff("admin")).toBe(true);
    expect(isStaff("member")).toBe(true);
    expect(isStaff("doctor")).toBe(false);
    expect(isStaff(undefined)).toBe(false);

    expect(canConfigure("doctor")).toBe(false);
    expect(roleLabel("doctor")).toBe("Doctor");
    expect(roleLabel("owner")).toBe("Propietario");
    expect(roleLabel("member")).toBe("Equipo");
  });

  it("filtra appNavGroups y settingsSections para role=doctor sin tocar roles de staff", () => {
    const docGroups = appNavGroups({ agenda: true, role: "doctor" });
    const docHrefs = docGroups.flatMap((g) => g.items.map((i) => i.href));
    expect(docHrefs).toEqual(["/bookings", "/inbox", "/settings/calendar", "/agent"]);
    expect(docHrefs).not.toContain("/pipeline");
    expect(docHrefs).not.toContain("/contacts");
    expect(docHrefs).not.toContain("/lab");

    const docSettings = settingsSections({
      agenda: true,
      atribucion: true,
      instagram: true,
      api: true,
      role: "doctor",
    });
    const docSetHrefs = docSettings.flatMap((s) => s.links.map((l) => l.href));
    expect(docSetHrefs).toEqual(["/settings/calendar", "/settings/appearance"]);
    expect(docSetHrefs).not.toContain("/settings/whatsapp");
    expect(docSetHrefs).not.toContain("/settings/ai");
    expect(docSetHrefs).not.toContain("/settings/team");

    const memberHrefs = appNavGroups({ agenda: true, role: "member" }).flatMap(
      (g) => g.items.map((i) => i.href)
    );
    expect(memberHrefs).toContain("/inbox");
    expect(memberHrefs).toContain("/bookings");
  });

  it("forbidDoctor devuelve 403 para doctor y null para staff", () => {
    const res = forbidDoctor({ role: "doctor" });
    expect(res?.status).toBe(403);
    expect(forbidDoctor({ role: "owner" })).toBeNull();
    expect(forbidDoctor({ role: "member" })).toBeNull();
  });
});

describe("Slice 6: aislamiento de /api/calendar/agendas para doctor", () => {
  const doctorSession = {
    userId: "usr_luis",
    organizationId: "org_1",
    role: "doctor",
  };
  const ownerSession = {
    userId: "usr_owner",
    organizationId: "org_1",
    role: "owner",
  };
  const agendaLuis = {
    id: "agd_luis",
    organizationId: "org_1",
    userId: "usr_luis",
    name: "Dr. Luis",
    active: true,
  };
  const agendaMaria = {
    id: "agd_maria",
    organizationId: "org_1",
    userId: "usr_maria",
    name: "Dra. María",
    active: true,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("AGENDA", "on");
  });

  it("GET devuelve solo el calendario propio del doctor", async () => {
    agendaMocks.getAgendaByUserId.mockResolvedValue(agendaLuis);
    const res = await agendasHttp.GET(doctorSession);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { agendas: { id: string }[] };
    expect(json.agendas.map((a) => a.id)).toEqual(["agd_luis"]);
  });

  it("POST y DELETE devuelven 403 para doctor", async () => {
    const postRes = await agendasHttp.POST(
      doctorSession,
      new Request("http://crm.test/api/calendar/agendas", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Otro" }),
      })
    );
    expect(postRes.status).toBe(403);

    const delRes = await agendasHttp.DELETE(
      doctorSession,
      new Request("http://crm.test/api/calendar/agendas/agd_luis", {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: "agd_luis" }) }
    );
    expect(delRes.status).toBe(403);
  });

  it("PATCH impide editar la agenda de otro doctor y bloquea cambiar active/userId propio", async () => {
    agendaMocks.getAgendaById.mockResolvedValue(agendaMaria);
    const otherRes = await agendasHttp.PATCH(
      doctorSession,
      new Request("http://crm.test/api/calendar/agendas/agd_maria", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slotMinutes: 45 }),
      }),
      { params: Promise.resolve({ id: "agd_maria" }) }
    );
    expect(otherRes.status).toBe(403);

    agendaMocks.getAgendaById.mockResolvedValue(agendaLuis);
    agendaMocks.updateAgenda.mockResolvedValue({ ...agendaLuis, slotMinutes: 45 });
    const ownRes = await agendasHttp.PATCH(
      doctorSession,
      new Request("http://crm.test/api/calendar/agendas/agd_luis", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slotMinutes: 45, active: false, userId: null }),
      }),
      { params: Promise.resolve({ id: "agd_luis" }) }
    );
    expect(ownRes.status).toBe(200);
    expect(agendaMocks.updateAgenda).toHaveBeenCalledWith(
      "org_1",
      "agd_luis",
      expect.objectContaining({
        slotMinutes: 45,
        active: undefined,
        userId: undefined,
      })
    );

    agendaMocks.listAgendas.mockResolvedValue([agendaLuis, agendaMaria]);
    const ownerList = await agendasHttp.GET(ownerSession);
    expect(((await ownerList.json()) as { agendas: unknown[] }).agendas).toHaveLength(2);
  });
});
