import { WhatsappWizard } from "@/components/settings/whatsapp-wizard";
import { guardStaffPage } from "@/server/auth/doctor";

export const dynamic = "force-dynamic";

export default async function WhatsappSettingsPage() {
  await guardStaffPage("/settings/calendar");
  return <WhatsappWizard />;
}
