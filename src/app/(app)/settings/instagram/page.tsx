import { notFound } from "next/navigation";
import { InstagramClient } from "@/components/settings/instagram-client";
import { guardStaffPage } from "@/server/auth/doctor";
import { isChannelEnabled } from "@/server/channels/enabled";

export const dynamic = "force-dynamic";

export default async function InstagramSettingsPage() {
  await guardStaffPage("/settings/calendar");
  // Sin el canal encendido esta pantalla no existe en esta instancia (ADR-001).
  if (!isChannelEnabled("instagram")) notFound();
  return <InstagramClient />;
}
