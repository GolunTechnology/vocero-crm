import { TeamClient } from "@/components/settings/team-client";
import { guardStaffPage } from "@/server/auth/doctor";

export const dynamic = "force-dynamic";

export default async function TeamSettingsPage() {
  await guardStaffPage("/settings/calendar");
  return <TeamClient />;
}
