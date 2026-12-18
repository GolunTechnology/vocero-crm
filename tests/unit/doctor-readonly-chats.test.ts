import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  dbQueue: [] as unknown[][],
  getAgendaByUserId: vi.fn(),
  listConversations: vi.fn(),
  withPins: vi.fn(),
  getConversation: vi.fn(),
  listMessages: vi.fn(),
  resolverCitas: vi.fn(),
  reaccionesDe: vi.fn(),
  eventosDeConversacion: vi.fn(),
  listarNotas: vi.fn(),
  buscarMensajes: vi.fn(),
  sendText: vi.fn(),
  updateConversation: vi.fn(),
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
    for (const m of ["select", "from", "where", "orderBy", "limit", "returning"]) {
      b[m] = () => b;
    }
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
  };
});

vi.mock("@/server/inbox/queries", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/inbox/queries")>();
  return {
    ...original,
    listConversations: mocks.listConversations,
    getConversation: mocks.getConversation,
    listMessages: mocks.listMessages,
    updateConversation: mocks.updateConversation,
  };
});

vi.mock("@/server/inbox/pins", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/inbox/pins")>();
  return {
    ...original,
    withPins: mocks.withPins,
  };
});

vi.mock("@/server/inbox/quotes", () => ({
  resolverCitas: mocks.resolverCitas,
}));

vi.mock("@/server/inbox/reacciones", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/inbox/reacciones")>();
  return {
    ...original,
    reaccionesDe: mocks.reaccionesDe,
  };
});

vi.mock("@/server/inbox/eventos", () => ({
  eventosDeConversacion: mocks.eventosDeConversacion,
}));

vi.mock("@/server/notas", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/notas")>();
  return {
    ...original,
    listarNotas: mocks.listarNotas,
  };
});

vi.mock("@/server/inbox/buscar-mensajes", () => ({
  buscarMensajes: mocks.buscarMensajes,
}));

vi.mock("@/server/inbox/send", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/inbox/send")>();
  return {
    ...original,
    sendText: mocks.sendText,
  };
});

import * as conversationsHttp from "@/server/http/conversations";
import * as messagesHttp from "@/server/http/conversation-messages";
import * as notesHttp from "@/server/http/conversation-notes";
import { GET as getEventos } from "@/app/api/conversations/[id]/eventos/route";
import { GET as searchMessages } from "@/app/api/conversations/search-messages/route";
import { PATCH as patchConversation } from "@/app/api/conversations/[id]/route";
import { POST as sendMedia } from "@/app/api/conversations/[id]/messages/media/route";
import { POST as sendTemplate } from "@/app/api/conversations/[id]/messages/template/route";
import { POST as forwardMessage } from "@/app/api/conversations/[id]/messages/forward/route";
import { POST as forwardImage } from "@/app/api/conversations/[id]/messages/forward-image/route";
import { POST as postReaction } from "@/app/api/conversations/[id]/messages/[messageId]/reaction/route";
import { DELETE as deleteNote } from "@/app/api/conversations/[id]/notes/[noteId]/route";
import { POST as pinConv, DELETE as unpinConv } from "@/app/api/conversations/[id]/pin/route";
import { GET as getMedia } from "@/app/api/media/[assetId]/route";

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

const agendaLuis = {
  id: "agd_luis",
  organizationId: "org_1",
  userId: "usr_luis",
  name: "Dr. Luis",
};

function makeConv(id: string, contactId: string) {
  return {
    id,
    channel: "whatsapp",
    aiEnabled: true,
    handoffAt: null,
    unreadCount: 2,
    pinnedAt: null,
    lastMessageAt: "2026-10-01T12:00:00.000Z",
    windowOpen: true,
    contact: { id: contactId, name: `Paciente ${contactId}`, phone: "584120000000" },
    preview: { text: "Hola", direction: "in", type: "text" },
  };
}

describe("Slice 9 — lectura aislada de chats para doctores", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.dbQueue = [];
    mocks.session.mockResolvedValue(doctorSession);
    mocks.getAgendaByUserId.mockResolvedValue(agendaLuis);
    mocks.resolverCitas.mockResolvedValue(new Map());
    mocks.reaccionesDe.mockResolvedValue(new Map());
    mocks.withPins.mockImplementation((list: unknown[]) => Promise.resolve(list));
  });

  it("GET /api/conversations sin agenda asignada ni citas devuelve []", async () => {
    mocks.getAgendaByUserId.mockResolvedValue(null);
    const res = await conversationsHttp.GET(
      doctorSession,
      new Request("http://localhost/api/conversations")
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ conversations: [] });
    expect(mocks.listConversations).not.toHaveBeenCalled();
  });

  it("GET /api/conversations devuelve solo conversaciones de pacientes agendados con el doctor", async () => {
    mocks.dbQueue = [
      [{ conversationId: "cv_luis", contactId: "ct_ana" }],
      [{ id: "cv_luis" }, { id: "cv_ana_2" }],
    ];
    mocks.listConversations.mockResolvedValue([
      makeConv("cv_luis", "ct_ana"),
      makeConv("cv_ana_2", "ct_ana"),
      makeConv("cv_otro_doc", "ct_pedro"),
    ]);

    const res = await conversationsHttp.GET(
      doctorSession,
      new Request("http://localhost/api/conversations")
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { conversations: Array<{ id: string }> };
    expect(body.conversations.map((c) => c.id)).toEqual(["cv_luis", "cv_ana_2"]);
    expect(mocks.withPins).not.toHaveBeenCalled();
  });

  it("staff GET /api/conversations sigue viendo todas las conversaciones y sus fijados", async () => {
    mocks.listConversations.mockResolvedValue([
      makeConv("cv_luis", "ct_ana"),
      makeConv("cv_otro_doc", "ct_pedro"),
    ]);

    const res = await conversationsHttp.GET(
      staffSession,
      new Request("http://localhost/api/conversations")
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { conversations: Array<{ id: string }> };
    expect(body.conversations).toHaveLength(2);
    expect(mocks.withPins).toHaveBeenCalledTimes(1);
  });

  it("GET messages, eventos y notes permiten chat agendado y bloquean (403) chat ajeno", async () => {
    // Chat ajeno → 403 en todos
    mocks.dbQueue = [[{ conversationId: "cv_luis", contactId: "ct_ana" }], [{ id: "cv_luis" }]];
    const msgForbidden = await messagesHttp.GET(
      doctorSession,
      new Request("http://localhost/api/conversations/cv_ajena/messages"),
      { params: Promise.resolve({ id: "cv_ajena" }) }
    );
    expect(msgForbidden.status).toBe(403);

    mocks.dbQueue = [[{ conversationId: "cv_luis", contactId: "ct_ana" }], [{ id: "cv_luis" }]];
    const evForbidden = await getEventos(
      new Request("http://localhost/api/conversations/cv_ajena/eventos"),
      { params: Promise.resolve({ id: "cv_ajena" }) }
    );
    expect(evForbidden.status).toBe(403);

    mocks.dbQueue = [[{ conversationId: "cv_luis", contactId: "ct_ana" }], [{ id: "cv_luis" }]];
    const notesForbidden = await notesHttp.GET(
      doctorSession,
      new Request("http://localhost/api/conversations/cv_ajena/notes"),
      { params: Promise.resolve({ id: "cv_ajena" }) }
    );
    expect(notesForbidden.status).toBe(403);

    // Chat propio → 200
    mocks.dbQueue = [[{ conversationId: "cv_luis", contactId: "ct_ana" }], [{ id: "cv_luis" }]];
    mocks.getConversation.mockResolvedValue({ conversation: { id: "cv_luis" }, contact: {} });
    mocks.listMessages.mockResolvedValue([]);
    const msgOk = await messagesHttp.GET(
      doctorSession,
      new Request("http://localhost/api/conversations/cv_luis/messages"),
      { params: Promise.resolve({ id: "cv_luis" }) }
    );
    expect(msgOk.status).toBe(200);

    mocks.dbQueue = [[{ conversationId: "cv_luis", contactId: "ct_ana" }], [{ id: "cv_luis" }]];
    mocks.eventosDeConversacion.mockResolvedValue([]);
    const evOk = await getEventos(
      new Request("http://localhost/api/conversations/cv_luis/eventos"),
      { params: Promise.resolve({ id: "cv_luis" }) }
    );
    expect(evOk.status).toBe(200);

    mocks.dbQueue = [[{ conversationId: "cv_luis", contactId: "ct_ana" }], [{ id: "cv_luis" }]];
    mocks.listarNotas.mockResolvedValue([]);
    const notesOk = await notesHttp.GET(
      doctorSession,
      new Request("http://localhost/api/conversations/cv_luis/notes"),
      { params: Promise.resolve({ id: "cv_luis" }) }
    );
    expect(notesOk.status).toBe(200);
  });

  it("search-messages y GET /api/media/[assetId] filtran y protegen adjuntos de otros doctores", async () => {
    mocks.dbQueue = [[{ conversationId: "cv_luis", contactId: "ct_ana" }], [{ id: "cv_luis" }]];
    mocks.buscarMensajes.mockResolvedValue([
      { conversationId: "cv_luis", messageId: "m1" },
      { conversationId: "cv_ajena", messageId: "m2" },
    ]);
    const searchRes = await searchMessages(
      new Request("http://localhost/api/conversations/search-messages?q=hola")
    );
    expect(searchRes.status).toBe(200);
    const searchBody = (await searchRes.json()) as {
      resultados: Array<{ conversationId: string }>;
    };
    expect(searchBody.resultados).toEqual([{ conversationId: "cv_luis", messageId: "m1" }]);

    // Media perteneciente solo a conversación ajena → 403
    mocks.dbQueue = [
      [{ id: "ast_1", organizationId: "org_1", kind: "image" }],
      [{ conversationId: "cv_luis", contactId: "ct_ana" }],
      [{ conversationId: "cv_ajena" }],
      [{ id: "cv_luis" }],
    ];
    const mediaRes = await getMedia(
      new Request("http://localhost/api/media/ast_1"),
      { params: Promise.resolve({ assetId: "ast_1" }) }
    );
    expect(mediaRes.status).toBe(403);
  });
});

describe("Slice 9 — bloqueo total de escritura (403) para doctores en chats", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.session.mockResolvedValue(doctorSession);
  });

  it("rechaza con 403 todos los endpoints de envío, reenvío, reacción, pausa IA, notas y pin", async () => {
    const ctxConv = { params: Promise.resolve({ id: "cv_luis" }) };

    const sendRes = await messagesHttp.POST(
      doctorSession,
      new Request("http://localhost/api/conversations/cv_luis/messages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Hola" }),
      }),
      ctxConv
    );
    expect(sendRes.status).toBe(403);

    const mediaRes = await sendMedia(
      new Request("http://localhost/api/conversations/cv_luis/messages/media", {
        method: "POST",
      }),
      ctxConv
    );
    expect(mediaRes.status).toBe(403);

    const tplRes = await sendTemplate(
      new Request("http://localhost/api/conversations/cv_luis/messages/template", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ templateId: "tp_1" }),
      }),
      ctxConv
    );
    expect(tplRes.status).toBe(403);

    const fwdRes = await forwardMessage(
      new Request("http://localhost/api/conversations/cv_luis/messages/forward", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sourceMessageId: "msg_1" }),
      }),
      ctxConv
    );
    expect(fwdRes.status).toBe(403);

    const fwdImgRes = await forwardImage(
      new Request("http://localhost/api/conversations/cv_luis/messages/forward-image", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sourceMessageId: "msg_1" }),
      }),
      ctxConv
    );
    expect(fwdImgRes.status).toBe(403);

    const reactRes = await postReaction(
      new Request("http://localhost/api/conversations/cv_luis/messages/msg_1/reaction", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ emoji: "👍" }),
      }),
      { params: Promise.resolve({ id: "cv_luis", messageId: "msg_1" }) }
    );
    expect(reactRes.status).toBe(403);

    const patchRes = await patchConversation(
      new Request("http://localhost/api/conversations/cv_luis", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ aiEnabled: false }),
      }),
      ctxConv
    );
    expect(patchRes.status).toBe(403);

    const notePostRes = await notesHttp.POST(
      doctorSession,
      new Request("http://localhost/api/conversations/cv_luis/notes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ texto: "Nota" }),
      }),
      ctxConv
    );
    expect(notePostRes.status).toBe(403);

    const noteDelRes = await deleteNote(
      new Request("http://localhost/api/conversations/cv_luis/notes/nt_1", {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: "cv_luis", noteId: "nt_1" }) }
    );
    expect(noteDelRes.status).toBe(403);

    const pinPostRes = await pinConv(
      new Request("http://localhost/api/conversations/cv_luis/pin", { method: "POST" }),
      ctxConv
    );
    expect(pinPostRes.status).toBe(403);

    const pinDelRes = await unpinConv(
      new Request("http://localhost/api/conversations/cv_luis/pin", { method: "DELETE" }),
      ctxConv
    );
    expect(pinDelRes.status).toBe(403);

    expect(mocks.sendText).not.toHaveBeenCalled();
    expect(mocks.updateConversation).not.toHaveBeenCalled();
  });

  it("staff mantiene permiso para enviar mensajes y actualizar conversación", async () => {
    mocks.session.mockResolvedValue(staffSession);
    mocks.sendText.mockResolvedValue({ messageId: "m_ok" });
    mocks.updateConversation.mockResolvedValue({ id: "cv_luis" });
    mocks.getConversation.mockResolvedValue(null);

    const sendRes = await messagesHttp.POST(
      staffSession,
      new Request("http://localhost/api/conversations/cv_luis/messages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Hola paciente" }),
      }),
      { params: Promise.resolve({ id: "cv_luis" }) }
    );
    expect(sendRes.status).toBe(200);

    const patchRes = await patchConversation(
      new Request("http://localhost/api/conversations/cv_luis", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ aiEnabled: false }),
      }),
      { params: Promise.resolve({ id: "cv_luis" }) }
    );
    expect(patchRes.status).toBe(200);
  });
});
