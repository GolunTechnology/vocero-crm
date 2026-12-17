import { notFound } from "next/navigation";
import { AdsClient } from "@/components/settings/ads-client";
import { guardStaffPage } from "@/server/auth/doctor";
import { atribucionEnabled } from "@/server/attribution/flag";

export const dynamic = "force-dynamic";

export default async function AdsSettingsPage() {
  await guardStaffPage("/settings/calendar");
  // Sin la bandera esta pantalla no existe en esta instancia.
  if (!atribucionEnabled()) notFound();
  return <AdsClient />;
}
