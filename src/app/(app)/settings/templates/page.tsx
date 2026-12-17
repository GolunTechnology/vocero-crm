import { TemplatesClient } from "@/components/settings/templates-client";
import { guardStaffPage } from "@/server/auth/doctor";

export const dynamic = "force-dynamic";

export default async function TemplatesSettingsPage() {
  await guardStaffPage("/settings/calendar");
  return <TemplatesClient />;
}
