import { useSearchParams } from "react-router-dom";

import { WorkbenchOverview } from "@/components/workspace/workbench/workbench-overview";
import { WorkbenchPersonalAppStage } from "@/components/workspace/workbench/workbench-personal-app-stage";

export default function WorkbenchPage() {
  const [searchParams] = useSearchParams();
  const personalAppId = searchParams.get("app")?.trim();
  if (personalAppId) {
    return <WorkbenchPersonalAppStage appId={personalAppId} />;
  }
  return <WorkbenchOverview />;
}
