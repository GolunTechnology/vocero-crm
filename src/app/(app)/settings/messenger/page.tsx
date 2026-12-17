import { notFound } from "next/navigation";
import { MessengerClient } from "@/components/settings/messenger-client";
import { guardStaffPage } from "@/server/auth/doctor";
import { isChannelEnabled } from "@/server/channels/enabled";

export const dynamic = "force-dynamic";

export default async function MessengerSettingsPage() {
  await guardStaffPage("/settings/calendar");
  // Sin el canal encendido esta pantalla no existe en esta instancia (ADR-001).
  if (!isChannelEnabled("messenger")) notFound();
  return <MessengerClient />;
}
