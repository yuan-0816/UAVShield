import { createContext, useContext, useState, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";

import {
  createMaterialUploadStore,
  type MaterialUploadJob,
  type MaterialUploadStore,
} from "./materialUploads";

export const MaterialUploadsContext = createContext<MaterialUploadStore | null>(null);

/** Read the shared queue; a detached panel still works on its own store. */
export function useMaterialUploads(projectPath: string): MaterialUploadStore {
  const context = useContext(MaterialUploadsContext);
  const queryClient = useQueryClient();
  const [fallback] = useState(() =>
    createMaterialUploadStore({
      projectPath,
      onCompleted: (testItemId, target) => {
        void queryClient.invalidateQueries({
          queryKey: ["inspection-materials", projectPath, testItemId, target],
        });
      },
    }),
  );
  return context ?? fallback;
}

export function useMaterialUploadJobs(store: MaterialUploadStore): MaterialUploadJob[] {
  return useSyncExternalStore(store.subscribe, store.getJobs);
}
