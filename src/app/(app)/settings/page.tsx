import { redirect } from "next/navigation";
import { isDoctor } from "@/lib/auth/roles";
import { getSessionOrNull } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const session = await getSessionOrNull();
  if (isDoctor(session?.role)) redirect("/settings/calendar");
  redirect("/settings/whatsapp");
}
