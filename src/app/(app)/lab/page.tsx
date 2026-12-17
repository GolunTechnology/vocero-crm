import { LabClient } from "@/components/lab/lab-client";
import { guardStaffPage } from "@/server/auth/doctor";

export const dynamic = "force-dynamic";

export default async function LabPage() {
  await guardStaffPage();
  return <LabClient />;
}
