import { and, eq } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { canConfigure } from "@/lib/auth/roles";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { getAgendaById } from "@/server/agenda/agendas";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  email: z.string().trim().email().optional(),
  role: z.enum(["member", "doctor"]).optional(),
  agendaId: z.string().trim().min(1).nullish(),
  password: z.string().min(8).max(128).optional(),
});

function isUniqueEmailError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = "code" in err ? String((err as { code?: unknown }).code) : "";
  if (code === "23505") return true;
  const msg = err instanceof Error ? err.message : "";
  return /unique|duplicate/i.test(msg);
}

async function getMember(organizationId: string, memberId: string) {
  const db = getDb();
  const rows = await db
    .select({
      id: schema.member.id,
      userId: schema.member.userId,
      role: schema.member.role,
    })
    .from(schema.member)
    .where(
      scoped(
        schema.member.organizationId,
        organizationId,
        eq(schema.member.id, memberId)
      )
    )
    .limit(1);
  return rows[0] ?? null;
}

export const PATCH = withAuth(async (session, req: Request, ctx: Params) => {
  if (!canConfigure(session.role)) {
    return apiError(403, "forbidden", "Solo el propietario puede editar cuentas");
  }
  const { id } = await ctx.params;
  const member = await getMember(session.organizationId, id);
  if (!member) {
    return apiError(404, "not_found", "Miembro no encontrado");
  }

  const body = await parseBody(req, patchSchema);
  if (!body.ok) return body.response;

  if (body.data.role !== undefined && member.role === "owner") {
    return apiError(
      422,
      "invalid_action",
      "No se puede cambiar el rol del propietario"
    );
  }

  const db = getDb();

  if (body.data.name !== undefined || body.data.email !== undefined) {
    const userSet: { name?: string; email?: string; updatedAt: Date } = {
      updatedAt: new Date(),
    };
    if (body.data.name !== undefined) userSet.name = body.data.name;
    if (body.data.email !== undefined) userSet.email = body.data.email;

    try {
      await db
        .update(schema.user)
        .set(userSet)
        .where(eq(schema.user.id, member.userId));
    } catch (err) {
      if (isUniqueEmailError(err)) {
        return apiError(
          409,
          "duplicate",
          "Ya existe una cuenta con ese correo"
        );
      }
      throw err;
    }
  }

  if (body.data.role !== undefined && body.data.role !== member.role) {
    await db.transaction(async (tx) => {
      await tx
        .update(schema.member)
        .set({ role: body.data.role })
        .where(
          and(
            eq(schema.member.organizationId, session.organizationId),
            eq(schema.member.id, member.id)
          )
        );
      if (body.data.role === "member" && body.data.agendaId === undefined) {
        await tx
          .update(schema.agenda)
          .set({ userId: null, updatedAt: new Date() })
          .where(
            and(
              eq(schema.agenda.organizationId, session.organizationId),
              eq(schema.agenda.userId, member.userId)
            )
          );
      }
    });
  }

  if (body.data.agendaId !== undefined) {
    const targetAgendaId = body.data.agendaId ?? null;
    if (targetAgendaId) {
      const agenda = await getAgendaById(session.organizationId, targetAgendaId);
      if (!agenda) {
        return apiError(404, "not_found", "Calendario no encontrado");
      }
      if (agenda.userId && agenda.userId !== member.userId) {
        return apiError(
          409,
          "agenda_assigned",
          "Ese calendario ya tiene otra cuenta asignada"
        );
      }
    }

    await db.transaction(async (tx) => {
      await tx
        .update(schema.agenda)
        .set({ userId: null, updatedAt: new Date() })
        .where(
          and(
            eq(schema.agenda.organizationId, session.organizationId),
            eq(schema.agenda.userId, member.userId)
          )
        );
      if (targetAgendaId) {
        await tx
          .update(schema.agenda)
          .set({ userId: member.userId, updatedAt: new Date() })
          .where(
            and(
              eq(schema.agenda.organizationId, session.organizationId),
              eq(schema.agenda.id, targetAgendaId)
            )
          );
      }
    });
  }

  if (body.data.password) {
    const hashed = await hashPassword(body.data.password);
    await db.transaction(async (tx) => {
      await tx
        .update(schema.account)
        .set({ password: hashed, updatedAt: new Date() })
        .where(
          and(
            eq(schema.account.userId, member.userId),
            eq(schema.account.providerId, "credential")
          )
        );
      await tx
        .delete(schema.session)
        .where(eq(schema.session.userId, member.userId));
    });
  }

  return Response.json({ ok: true });
});

export const DELETE = withAuth(async (session, _req: Request, ctx: Params) => {
  if (!canConfigure(session.role)) {
    return apiError(403, "forbidden", "Solo el propietario puede quitar accesos");
  }
  const { id } = await ctx.params;
  const member = await getMember(session.organizationId, id);
  if (!member) {
    return apiError(404, "not_found", "Miembro no encontrado");
  }
  if (member.role === "owner" || member.userId === session.userId) {
    return apiError(
      422,
      "invalid_action",
      "No puedes eliminar la cuenta del propietario ni tu propia sesión"
    );
  }

  const db = getDb();
  await db.transaction(async (tx) => {
    await tx
      .update(schema.agenda)
      .set({ userId: null, updatedAt: new Date() })
      .where(
        and(
          eq(schema.agenda.organizationId, session.organizationId),
          eq(schema.agenda.userId, member.userId)
        )
      );
    await tx
      .delete(schema.session)
      .where(eq(schema.session.userId, member.userId));
    await tx
      .delete(schema.member)
      .where(
        and(
          eq(schema.member.organizationId, session.organizationId),
          eq(schema.member.id, member.id)
        )
      );
    const remaining = await tx
      .select({ id: schema.member.id })
      .from(schema.member)
      .where(eq(schema.member.userId, member.userId))
      .limit(1);
    if (remaining.length === 0) {
      await tx.delete(schema.user).where(eq(schema.user.id, member.userId));
    }
  });

  return Response.json({ ok: true });
});
