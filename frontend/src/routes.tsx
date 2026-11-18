import { createBrowserRouter, type RouteObject } from "react-router-dom";

import { App } from "./App";
import { ExternalUploadPage } from "./pages/ExternalUploadPage";
import { HomePage } from "./pages/HomePage";
import { InspectionToolsPage } from "./pages/InspectionToolsPage";
import { ProjectCreatePage } from "./pages/ProjectCreatePage";
import { ProjectInformationPage } from "./pages/ProjectInformationPage";
import { ProjectOpenPage } from "./pages/ProjectOpenPage";
import { ProjectWorkspacePage } from "./pages/ProjectWorkspacePage";
import { StandardEditorPage } from "./pages/StandardEditorPage";
import { StandardsPage } from "./pages/StandardsPage";
import { NotFoundPage } from "./pages/WorkspacePage";

export const appRoutes: RouteObject[] = [
  {
    path: "/upload",
    element: <ExternalUploadPage />,
  },
  {
    path: "/",
    element: <App />,
    children: [
      { index: true, element: <HomePage /> },
      { path: "standards", element: <StandardsPage /> },
      { path: "standards/:standardVersionId", element: <StandardEditorPage /> },
      { path: "inspection-tools", element: <InspectionToolsPage /> },
      { path: "settings/project-information", element: <ProjectInformationPage /> },
      { path: "projects/new", element: <ProjectCreatePage /> },
      { path: "projects/open", element: <ProjectOpenPage /> },
      { path: "projects/workspace", element: <ProjectWorkspacePage /> },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
];

export function createAppRouter() {
  return createBrowserRouter(appRoutes);
}
