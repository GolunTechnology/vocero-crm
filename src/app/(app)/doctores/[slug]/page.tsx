import { and, asc, eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { DoctorProfileClient } from "@/components/doctores/doctor-profile-client";
import { canConfigure } from "@/lib/auth/roles";
import { getSessionOrNull } from "@/lib/auth/session";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { memberProfileSlug, resolveMemberBySlug } from "@/lib/slug";
import { listAgendas } from "@/server/agenda/agendas";
import { agendaEnabled } from "@/server/agenda/flag";
import { guardStaffPage } from "@/server/auth/doctor";

export const dynamic = "force-dynamic";

export default async function DoctorProfilePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  await guardStaffPage("/bookings");
  const session = await getSessionOrNull();
  if (!session || !canConfigure(session.role)) {
    redirect("/bookings");
  }

  const { slug } = await params;
  const db = getDb();
  const rows = await db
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
      agendaDescription: schema.agenda.description,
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

  const target = resolveMemberBySlug(slug, rows);
  if (!target) {
    notFound();
  }

  const agendas = await listAgendas(session.organizationId);

  return (
    <DoctorProfileClient
      agendaFeatureEnabled={agendaEnabled()}
      initialMember={{
        id: target.id,
        userId: target.userId,
        role: target.role,
        name: target.name,
        email: target.email,
        slug: memberProfileSlug(target, rows),
        createdAt: target.createdAt.toISOString(),
        agenda: target.agendaId
          ? {
              id: target.agendaId,
              name: target.agendaName!,
              color: target.agendaColor!,
              description: target.agendaDescription ?? null,
            }
          : null,
      }}
      initialAgendas={agendas.map((a) => ({
        id: a.id,
        name: a.name,
        color: a.color,
        description: a.description,
        userId: a.userId,
      }))}
    />
  );
}
