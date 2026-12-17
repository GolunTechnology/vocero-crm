import { QuickRepliesClient } from "@/components/settings/quick-replies-client";
import { guardStaffPage } from "@/server/auth/doctor";

export const dynamic = "force-dynamic";

export default async function QuickRepliesSettingsPage() {
  await guardStaffPage("/settings/calendar");
  return <QuickRepliesClient />;
}
