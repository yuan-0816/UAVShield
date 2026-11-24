import { Suspense, lazy } from "react";
import { useSearchParams } from "react-router-dom";

import { ProjectWorkspacePage } from "./ProjectWorkspacePage";

/** Prototype 預覽只在開發環境以 `?prototype=inspection` 掛載。

  用 DEV 條件下的動態匯入而不是靜態 import：靜態匯入會把 Prototype 元件與
  它的 CSS 一併打進 production bundle，違反票 35「正式功能不得匯入
  InspectionWorkbenchPrototype」；動態匯入在 production 是死分支，打包器會
  連同 chunk 一起剔除（票 35）。 */
const PrototypePreview = import.meta.env.DEV
  ? lazy(async () => ({
      default: (await import("./InspectionWorkbenchPrototype")).InspectionWorkbenchPrototype,
    }))
  : null;

export function ProjectWorkspaceRoute() {
  const [searchParams] = useSearchParams();

  if (PrototypePreview !== null && searchParams.get("prototype") === "inspection") {
    return (
      <Suspense fallback={null}>
        <PrototypePreview />
      </Suspense>
    );
  }
  return <ProjectWorkspacePage />;
}
