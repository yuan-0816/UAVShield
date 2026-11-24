import { useSearchParams } from "react-router-dom";

import { InspectionWorkbenchPrototype } from "./InspectionWorkbenchPrototype";
import { ProjectWorkspacePage } from "./ProjectWorkspacePage";

/** Prototype 預覽只在開發環境以 `?prototype=inspection` 掛載；正式頁面本身
  不匯入 Prototype 元件或它的記憶體資料（票 35）。 */
export function ProjectWorkspaceRoute() {
  const [searchParams] = useSearchParams();

  if (import.meta.env.DEV && searchParams.get("prototype") === "inspection") {
    return <InspectionWorkbenchPrototype />;
  }
  return <ProjectWorkspacePage />;
}
