import { PipelineClient } from "@/components/pipeline/pipeline-client";
import { guardStaffPage } from "@/server/auth/doctor";

export const dynamic = "force-dynamic";

export default async function PipelinePage() {
  await guardStaffPage();
  return <PipelineClient />;
}
