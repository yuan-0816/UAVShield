import { createContext, useContext, useEffect, useSyncExternalStore } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { useQueryClient } from "@tanstack/react-query";

import {
  createMaterialUploadStore,
  type MaterialUploadJob,
  type MaterialUploadStore,
} from "./materialUploads";

export const MaterialUploadsContext = createContext<MaterialUploadStore | null>(null);

/**
 * Fallback queue for a pane rendered outside the project provider.
 *
 * It is cached per project so two detached panes never build two queues for
 * the same upload work. The project page still mounts the provider, which is
 * the normal path.
 */
const fallbackStores = new Map<string, MaterialUploadStore>();
let fallbackQueryClient: QueryClient | null = null;

function fallbackStore(projectPath: string): MaterialUploadStore {
  const existing = fallbackStores.get(projectPath);
  if (existing !== undefined) {
    return existing;
  }
  const store = createMaterialUploadStore({
    projectPath,
    onCompleted: (testItemId, target) => {
      if (fallbackQueryClient === null) return;
      void fallbackQueryClient.invalidateQueries({
        queryKey: ["inspection-materials", projectPath, testItemId, target],
      });
    },
  });
  fallbackStores.set(projectPath, store);
  return store;
}

/** Read the shared queue; an unprovided pane shares the project fallback. */
export function useMaterialUploads(projectPath: string): MaterialUploadStore {
  const context = useContext(MaterialUploadsContext);
  const queryClient = useQueryClient();
  useEffect(() => {
    fallbackQueryClient = queryClient;
  }, [queryClient]);
  return context ?? fallbackStore(projectPath);
}

export function useMaterialUploadJobs(store: MaterialUploadStore): MaterialUploadJob[] {
  return useSyncExternalStore(store.subscribe, store.getJobs);
}

/** Test support: detached fallback queues must not leak between test cases. */
export function resetFallbackMaterialUploadStores(): void {
  fallbackStores.clear();
  fallbackQueryClient = null;
}
