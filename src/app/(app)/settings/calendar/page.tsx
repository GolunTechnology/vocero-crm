import { notFound } from "next/navigation";
import { AgendaClient } from "@/components/settings/agenda-client";
import { isDoctor } from "@/lib/auth/roles";
import { getSessionOrNull } from "@/lib/auth/session";
import { agendaEnabled } from "@/server/agenda/flag";

export const dynamic = "force-dynamic";

export default async function AgendaSettingsPage() {
  // Sin la bandera esta pantalla no existe en esta instancia.
  if (!agendaEnabled()) notFound();
  const session = await getSessionOrNull();
  return <AgendaClient doctorMode={isDoctor(session?.role)} />;
}
