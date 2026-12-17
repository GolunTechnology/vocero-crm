import { ContactsClient } from "@/components/contacts/contacts-client";
import { guardStaffPage } from "@/server/auth/doctor";

export const dynamic = "force-dynamic";

export default async function ContactsPage() {
  await guardStaffPage();
  return <ContactsClient />;
}
