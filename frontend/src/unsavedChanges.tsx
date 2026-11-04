import { useCallback, useMemo, useState } from "react";
import type { ReactNode } from "react";

import {
  UnsavedChangesContext,
  type UnsavedChangesContextValue,
  type UnsavedRegistration,
} from "./useUnsavedChanges";

export function UnsavedChangesProvider({ children }: { children: ReactNode }) {
  const [registrations, setRegistrations] = useState<Map<string, UnsavedRegistration>>(new Map());

  const register = useCallback((id: string, registration: UnsavedRegistration) => {
    setRegistrations((previous) => {
      const current = previous.get(id);
      if (
        current !== undefined &&
        current.dirty === registration.dirty &&
        current.discardRef === registration.discardRef
      ) {
        return previous;
      }
      const next = new Map(previous);
      next.set(id, registration);
      return next;
    });
  }, []);

  const unregister = useCallback((id: string) => {
    setRegistrations((previous) => {
      if (!previous.has(id)) {
        return previous;
      }
      const next = new Map(previous);
      next.delete(id);
      return next;
    });
  }, []);

  const discardAll = useCallback(async () => {
    for (const registration of registrations.values()) {
      if (registration.dirty) {
        await registration.discardRef.current?.();
      }
    }
  }, [registrations]);

  const value = useMemo<UnsavedChangesContextValue>(
    () => ({
      anyDirty: [...registrations.values()].some((registration) => registration.dirty),
      register,
      unregister,
      discardAll,
    }),
    [registrations, register, unregister, discardAll],
  );

  return <UnsavedChangesContext.Provider value={value}>{children}</UnsavedChangesContext.Provider>;
}
