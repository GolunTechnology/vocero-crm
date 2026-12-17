import { AiClient } from "@/components/settings/ai-client";
import { guardStaffPage } from "@/server/auth/doctor";

export const dynamic = "force-dynamic";

export default async function AiSettingsPage() {
  await guardStaffPage("/settings/calendar");
  return <AiClient />;
}
