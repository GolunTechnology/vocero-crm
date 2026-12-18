import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { getAuth, runInternalSignup } from "@/lib/auth";
import { canConfigure } from "@/lib/auth/roles";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { memberProfileSlug } from "@/lib/slug";
import { getAgendaById } from "@/server/agenda/agendas";
import { forbidDoctor } from "@/server/auth/doctor";

export const dynamic = "force-dynamic";

export const GET = withAuth(async (session) => {
  const denied = forbidDoctor(session);
  if (denied) return denied;

  const db = getDb();
  const members = await db
    .select({
      id: schema.member.id,
      userId: schema.member.userId,
      role: schema.member.role,
      createdAt: schema.member.createdAt,
      name: schema.user.name,
      email: schema.user.email,
      agendaId: schema.agenda.id,
      agendaName: schema.agenda.name,
      agendaColor: schema.agenda.color,
    })
    .from(schema.member)
    .innerJoin(schema.user, eq(schema.member.userId, schema.user.id))
    .leftJoin(
      schema.agenda,
      and(
        eq(schema.agenda.userId, schema.member.userId),
        eq(schema.agenda.organizationId, session.organizationId)
      )
    )
    .where(scoped(schema.member.organizationId, session.organizationId))
    .orderBy(asc(schema.member.createdAt));

  return Response.json({
    members: members.map((m) => ({
      id: m.id,
      userId: m.userId,
      role: m.role,
      name: m.name,
      email: m.email,
      slug: memberProfileSlug(m, members),
      createdAt: m.createdAt.toISOString(),
      agenda: m.agendaId
        ? { id: m.agendaId, name: m.agendaName!, color: m.agendaColor! }
        : null,
    })),
  });
});

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email(),
  password: z.string().min(8).max(128),
  role: z.enum(["member", "doctor"]).default("member"),
  agendaId: z.string().trim().min(1).nullish(),
});

/** Alta de cuenta de equipo o doctor (owner/admin): email + contraseña temporal. */
export const POST = withAuth(async (session, req: Request) => {
  if (!canConfigure(session.role)) {
    return apiError(403, "forbidden", "Solo el propietario puede crear cuentas");
  }
  const body = await parseBody(req, createSchema);
  if (!body.ok) return body.response;

  const agendaId =
    body.data.role === "doctor" ? (body.data.agendaId ?? null) : null;
  if (agendaId) {
    const agenda = await getAgendaById(session.organizationId, agendaId);
    if (!agenda) {
      return apiError(404, "not_found", "Calendario no encontrado");
    }
    if (agenda.userId) {
      return apiError(
        409,
        "agenda_assigned",
        "Ese calendario ya tiene una cuenta asignada"
      );
    }
  }

  const auth = getAuth();
  let newUserId: string;
  try {
    const result = await runInternalSignup(() =>
      auth.api.signUpEmail({
        body: {
          name: body.data.name,
          email: body.data.email,
          password: body.data.password,
        },
      })
    );
    newUserId = result.user.id;
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "No se pudo crear la cuenta";
    if (/exist/i.test(message)) {
      return apiError(409, "duplicate", "Ya existe una cuenta con ese correo");
    }
    return apiError(422, "invalid", message);
  }

  const db = getDb();
  await db.transaction(async (tx) => {
    await tx
      .insert(schema.member)
      .values({
        id: newId("member"),
        organizationId: session.organizationId,
        userId: newUserId,
        role: body.data.role,
      })
      .onConflictDoNothing();

    if (agendaId) {
      await tx
        .update(schema.agenda)
        .set({ userId: newUserId, updatedAt: new Date() })
        .where(
          and(
            eq(schema.agenda.organizationId, session.organizationId),
            eq(schema.agenda.id, agendaId)
          )
        );
    }
  });

  return Response.json(
    {
      ok: true,
      userId: newUserId,
      role: body.data.role,
      agendaId,
    },
    { status: 201 }
  );
});
