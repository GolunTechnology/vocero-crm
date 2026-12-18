import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  memberProfileSlug,
  resolveMemberBySlug,
  slugifyProfile,
} from "@/lib/slug";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  dbQueue: [] as unknown[][],
  updatedSets: [] as Record<string, unknown>[],
  throwOnUpdate: null as Error | null,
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
    b.update = () => ({
      set: (vals: Record<string, unknown>) => {
        mocks.updatedSets.push(vals);
        if (mocks.throwOnUpdate) {
          const err = mocks.throwOnUpdate;
          mocks.throwOnUpdate = null;
          throw err;
        }
        return b;
      },
    });
    b.delete = () => b;
    b.transaction = async (cb: (tx: unknown) => Promise<unknown>) => cb(makeBuilder());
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
    getAgendaById: mocks.getAgendaById,
  };
});

import { PATCH } from "@/app/api/settings/team/[id]/route";

describe("Slice 12 — slugs limpios de doctores y equipo", () => {
  const list = [
    { id: "mem_1111", name: "Dr. Jesús" },
    { id: "mem_2222", name: "Dra. María" },
    { id: "mem_a1b2", name: "Dr. Luis" },
    { id: "mem_c3d4", name: "Dr. Luis" },
  ];

  it("slugifyProfile normaliza acentos, signos y espacios", () => {
    expect(slugifyProfile("Dr. Jesús")).toBe("dr-jesus");
    expect(slugifyProfile("Dra. María José")).toBe("dra-maria-jose");
    expect(slugifyProfile("   ")).toBe("perfil");
  });

  it("memberProfileSlug evita colisiones agregando sufijo cuando hay nombres repetidos", () => {
    expect(memberProfileSlug(list[0]!, list)).toBe("dr-jesus");
    expect(memberProfileSlug(list[1]!, list)).toBe("dra-maria");
    expect(memberProfileSlug(list[2]!, list)).toBe("dr-luis-a1b2");
    expect(memberProfileSlug(list[3]!, list)).toBe("dr-luis-c3d4");
  });

  it("resolveMemberBySlug resuelve por slug, nombre con acento o id exacto", () => {
    expect(resolveMemberBySlug("dr-jesus", list)?.id).toBe("mem_1111");
    expect(resolveMemberBySlug("Dr. Jesús", list)?.id).toBe("mem_1111");
    expect(resolveMemberBySlug("dr-luis-c3d4", list)?.id).toBe("mem_c3d4");
    expect(resolveMemberBySlug("mem_2222", list)?.id).toBe("mem_2222");
    expect(resolveMemberBySlug("inexistente", list)).toBeNull();
  });
});

describe("Slice 12 — PATCH /api/settings/team/[id] (nombre, correo, rol)", () => {
  const ownerSession = {
    userId: "usr_owner",
    organizationId: "org_1",
    role: "owner",
    email: "owner@clinica.test",
    name: "Dueña",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.dbQueue = [];
    mocks.updatedSets = [];
    mocks.throwOnUpdate = null;
    mocks.session.mockResolvedValue(ownerSession);
  });

  it("rechaza con 403 a usuarios sin rol de configuración (member / doctor)", async () => {
    mocks.session.mockResolvedValue({ ...ownerSession, role: "doctor" });
    const docRes = await PATCH(
      new Request("http://localhost/api/settings/team/mem_1", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Otro" }),
      }),
      { params: Promise.resolve({ id: "mem_1" }) }
    );
    expect(docRes.status).toBe(403);

    mocks.session.mockResolvedValue({ ...ownerSession, role: "member" });
    const memRes = await PATCH(
      new Request("http://localhost/api/settings/team/mem_1", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ role: "doctor" }),
      }),
      { params: Promise.resolve({ id: "mem_1" }) }
    );
    expect(memRes.status).toBe(403);
  });

  it("bloquea con 422 intentar cambiar el rol del propietario", async () => {
    mocks.dbQueue = [[{ id: "mem_owner", userId: "usr_owner", role: "owner" }]];
    const res = await PATCH(
      new Request("http://localhost/api/settings/team/mem_owner", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ role: "doctor" }),
      }),
      { params: Promise.resolve({ id: "mem_owner" }) }
    );
    expect(res.status).toBe(422);
  });

  it("actualiza nombre y correo, y devuelve 409 si el correo ya existe", async () => {
    mocks.dbQueue = [[{ id: "mem_luis", userId: "usr_luis", role: "member" }]];
    const okRes = await PATCH(
      new Request("http://localhost/api/settings/team/mem_luis", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Dr. Luis Pérez",
          email: "drluis@clinica.test",
        }),
      }),
      { params: Promise.resolve({ id: "mem_luis" }) }
    );
    expect(okRes.status).toBe(200);
    expect(mocks.updatedSets[0]?.name).toBe("Dr. Luis Pérez");
    expect(mocks.updatedSets[0]?.email).toBe("drluis@clinica.test");

    mocks.dbQueue = [[{ id: "mem_luis", userId: "usr_luis", role: "member" }]];
    mocks.throwOnUpdate = Object.assign(new Error("duplicate key value"), {
      code: "23505",
    });
    const dupRes = await PATCH(
      new Request("http://localhost/api/settings/team/mem_luis", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "otro@clinica.test" }),
      }),
      { params: Promise.resolve({ id: "mem_luis" }) }
    );
    expect(dupRes.status).toBe(409);
  });

  it("cambia rol member <-> doctor y desvincula agenda si vuelve a member", async () => {
    mocks.dbQueue = [[{ id: "mem_luis", userId: "usr_luis", role: "member" }]];
    const toDoc = await PATCH(
      new Request("http://localhost/api/settings/team/mem_luis", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ role: "doctor" }),
      }),
      { params: Promise.resolve({ id: "mem_luis" }) }
    );
    expect(toDoc.status).toBe(200);
    expect(mocks.updatedSets.some((s) => s.role === "doctor")).toBe(true);

    mocks.updatedSets = [];
    mocks.dbQueue = [[{ id: "mem_luis", userId: "usr_luis", role: "doctor" }]];
    const toMember = await PATCH(
      new Request("http://localhost/api/settings/team/mem_luis", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ role: "member" }),
      }),
      { params: Promise.resolve({ id: "mem_luis" }) }
    );
    expect(toMember.status).toBe(200);
    expect(mocks.updatedSets.some((s) => s.role === "member")).toBe(true);
    expect(mocks.updatedSets.some((s) => s.userId === null)).toBe(true);
  });
});
