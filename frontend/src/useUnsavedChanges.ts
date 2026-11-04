import { createContext, useContext, useEffect, useId, useRef } from "react";
import type { RefObject } from "react";

export type UnsavedDiscard = () => void | Promise<void>;

export type UnsavedRegistration = {
  dirty: boolean;
  discardRef: RefObject<UnsavedDiscard | undefined>;
};

export type UnsavedChangesContextValue = {
  anyDirty: boolean;
  register: (id: string, registration: UnsavedRegistration) => void;
  unregister: (id: string) => void;
  discardAll: () => Promise<void>;
};

export const UnsavedChangesContext = createContext<UnsavedChangesContextValue | null>(null);

export function useUnsavedChangesContext(): UnsavedChangesContextValue | null {
  return useContext(UnsavedChangesContext);
}

export function useUnsavedChanges(dirty: boolean, discard?: UnsavedDiscard): void {
  const context = useContext(UnsavedChangesContext);
  const discardRef = useRef(discard);
  const id = useId();
  const register = context?.register;
  const unregister = context?.unregister;

  useEffect(() => {
    discardRef.current = discard;
  });

  useEffect(() => {
    if (register === undefined || unregister === undefined) {
      return;
    }
    register(id, { dirty, discardRef });
    return () => unregister(id);
  }, [register, unregister, id, dirty]);

  useEffect(() => {
    if (!dirty) {
      return;
    }
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [dirty]);
}
