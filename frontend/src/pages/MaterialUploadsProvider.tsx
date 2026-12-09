import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { MaterialUploadsContext } from "./MaterialUploadsContext";
import { createMaterialUploadStore } from "./materialUploads";

/** Mounted once per project so every work pane reads the same queue. */
export function MaterialUploadsProvider({
  projectPath,
  children,
}: {
  projectPath: string;
  children: ReactNode;
}) {
  const queryClient = useQueryClient();
  const [store] = useState(() =>
    createMaterialUploadStore({
      projectPath,
      onCompleted: (testItemId, target) => {
        void queryClient.invalidateQueries({
          queryKey: ["inspection-materials", projectPath, testItemId, target],
        });
      },
    }),
  );
  return (
    <MaterialUploadsContext.Provider value={store}>{children}</MaterialUploadsContext.Provider>
  );
}
