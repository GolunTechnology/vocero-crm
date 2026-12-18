import { AgentClient } from "@/components/agent/agent-client";
import { isDoctor } from "@/lib/auth/roles";
import { getSessionOrNull } from "@/lib/auth/session";
import { listAgendas } from "@/server/agenda/agendas";
import { resolveDoctorAgenda } from "@/server/auth/doctor";

export const dynamic = "force-dynamic";

export default async function AgentPage() {
  const session = await getSessionOrNull();
  const doctorMode = isDoctor(session?.role);

  if (doctorMode && session) {
    const own = await resolveDoctorAgenda(session.organizationId, session.userId);
    return (
      <AgentClient
        doctorMode
        doctorAgenda={
          own
            ? {
                id: own.id,
                name: own.name,
                description: own.description,
                color: own.color,
              }
            : null
        }
      />
    );
  }

  const agendas = session
    ? (await listAgendas(session.organizationId)).map((a) => ({
        id: a.id,
        name: a.name,
        description: a.description,
        color: a.color,
      }))
    : [];

  return <AgentClient agendas={agendas} />;
}
