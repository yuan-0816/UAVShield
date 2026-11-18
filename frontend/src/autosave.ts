import { useEffect, useRef, useState } from "react";

/** Unified autosave coordinator: one save state machine per edited work.

Requests for the same work are serialized (at most one in flight), snapshots
scheduled while a request is in flight are merged into a single pending
snapshot, and a response only marks the content as saved when no newer local
edit happened while it was in flight.
*/

export type AutosavePhase = "saved" | "unsaved" | "saving" | "failed";

export type AutosaveState = {
  phase: AutosavePhase;
  error: unknown;
};

export type AutosaveOptions<TBody, TResponse> = {
  /** Server revision the first request must expect. */
  revision: number;
  /** Send one snapshot with the given expected revision. */
  send: (expectedRevision: number, body: TBody) => Promise<TResponse>;
  /** Persist the response (server truth) and return its revision. */
  onSaved: (response: TResponse) => number;
};

export type AutosaveController<TBody> = {
  state: AutosaveState;
  /** Merge the newest snapshot and save as soon as the work is idle. */
  schedule: (body: TBody) => void;
  /** Resend the snapshot kept after a failure. */
  retry: () => void;
  /** Adopt a revision produced by a structure command outside this coordinator. */
  sync: (revision: number) => void;
};

export function useAutosave<TBody, TResponse>(
  options: AutosaveOptions<TBody, TResponse>,
): AutosaveController<TBody> {
  const [state, setState] = useState<AutosaveState>({ phase: "saved", error: null });
  const optionsRef = useRef(options);
  const contextRef = useRef<{
    pending: TBody | null;
    inFlight: boolean;
    revision: number;
    editVersion: number;
    sentVersion: number;
  } | null>(null);
  if (contextRef.current === null) {
    contextRef.current = {
      pending: null,
      inFlight: false,
      revision: options.revision,
      editVersion: 0,
      sentVersion: 0,
    };
  }

  useEffect(() => {
    optionsRef.current = options;
  });

  async function flush(): Promise<void> {
    const context = contextRef.current;
    if (context === null || context.inFlight || context.pending === null) {
      return;
    }
    const body = context.pending;
    context.pending = null;
    context.inFlight = true;
    context.sentVersion = context.editVersion;
    setState({ phase: "saving", error: null });
    try {
      const response = await optionsRef.current.send(context.revision, body);
      context.revision = optionsRef.current.onSaved(response);
      const hasNewerContent =
        context.pending !== null || context.editVersion !== context.sentVersion;
      context.inFlight = false;
      if (hasNewerContent) {
        setState({ phase: "unsaved", error: null });
        void flush();
      } else {
        setState({ phase: "saved", error: null });
      }
    } catch (error) {
      if (context.pending === null) {
        context.pending = body;
      }
      context.inFlight = false;
      setState({ phase: "failed", error });
    }
  }

  function schedule(body: TBody): void {
    const context = contextRef.current;
    if (context === null) {
      return;
    }
    context.pending = body;
    context.editVersion += 1;
    setState({ phase: "unsaved", error: null });
    if (!context.inFlight) {
      void flush();
    }
  }

  function retry(): void {
    const context = contextRef.current;
    if (context === null || context.inFlight || context.pending === null) {
      return;
    }
    void flush();
  }

  function sync(revision: number): void {
    const context = contextRef.current;
    if (context === null) {
      return;
    }
    context.revision = revision;
  }

  return { state, schedule, retry, sync };
}
