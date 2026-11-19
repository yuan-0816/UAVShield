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

/** Result of one conflict recovery: fresh revision plus the snapshot to
  resend (local edits kept, untouched fields taken from the server). */
export type AutosaveRecovery<TBody> = {
  revision: number;
  body: TBody;
};

export type AutosaveOptions<TBody, TResponse> = {
  /** Server revision the first request must expect. */
  revision: number;
  /** Send one snapshot with the given expected revision. */
  send: (expectedRevision: number, body: TBody) => Promise<TResponse>;
  /** Persist the response (server truth) and return its revision. */
  onSaved: (response: TResponse) => number;
  /** True when a save failed because the expected revision expired. */
  isRevisionConflict?: (error: unknown) => boolean;
  /** Recover once from an expired revision: re-fetch the saved work, keep
    every local unsaved edit, and return the fresh revision plus the
    snapshot to resend. Called at most once per failed save cycle; when it
    resolves the pending snapshot is resent exactly once with the new
    revision, and any failure (reload or resend) surfaces the failed state
    while the local snapshot stays pending for a manual retry. */
  recoverConflict?: (pendingBody: TBody) => Promise<AutosaveRecovery<TBody>>;
};

export type AutosaveController<TBody> = {
  state: AutosaveState;
  /** Merge the newest snapshot and save as soon as the work is idle. */
  schedule: (body: TBody) => void;
  /** Resend the snapshot kept after a failure. */
  retry: () => void;
  /** Adopt a revision produced by a structure command outside this coordinator. */
  sync: (revision: number) => void;
  /** Resolve when nothing is pending or in flight; reject if the save failed.

    Callers that must not touch the server before local edits are safe, such
    as switching a decision answer, await this first.
  */
  waitUntilSaved: () => Promise<void>;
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
    recoveryUsed: boolean;
  } | null>(null);
  const waitersRef = useRef<{ resolve: () => void; reject: (error: unknown) => void }[]>([]);
  if (contextRef.current === null) {
    contextRef.current = {
      pending: null,
      inFlight: false,
      revision: options.revision,
      editVersion: 0,
      sentVersion: 0,
      recoveryUsed: false,
    };
  }

  useEffect(() => {
    optionsRef.current = options;
  });

  function settleWaiters(saved: boolean, error?: unknown): void {
    const waiters = waitersRef.current.splice(0);
    for (const waiter of waiters) {
      if (saved) {
        waiter.resolve();
      } else {
        waiter.reject(error);
      }
    }
  }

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
      context.recoveryUsed = false;
      const hasNewerContent =
        context.pending !== null || context.editVersion !== context.sentVersion;
      context.inFlight = false;
      if (hasNewerContent) {
        setState({ phase: "unsaved", error: null });
        void flush();
      } else {
        setState({ phase: "saved", error: null });
        settleWaiters(true);
      }
    } catch (error) {
      const recover = optionsRef.current.recoverConflict;
      const conflicted = optionsRef.current.isRevisionConflict?.(error) === true;
      if (conflicted && recover !== undefined && !context.recoveryUsed) {
        // One bounded recovery per failed cycle: keep the local changes
        // pending, reload the saved work for a fresh revision, then resend
        // the merged snapshot exactly once.
        context.recoveryUsed = true;
        if (context.pending === null) {
          context.pending = body;
        }
        const latest = context.pending;
        let reloaded: AutosaveRecovery<TBody>;
        try {
          reloaded = await recover(latest);
        } catch (reloadError) {
          context.inFlight = false;
          setState({ phase: "failed", error: reloadError });
          settleWaiters(false, reloadError);
          return;
        }
        context.revision = reloaded.revision;
        if (context.pending === latest) {
          // Newer edits scheduled during the reload stay pending instead and
          // follow with the fresh revision after this resend.
          context.pending = reloaded.body;
        }
        context.inFlight = false;
        void flush();
        return;
      }
      if (context.pending === null) {
        context.pending = body;
      }
      context.inFlight = false;
      setState({ phase: "failed", error });
      settleWaiters(false, error);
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
    // A manual retry is a fresh intent: it earns one new recovery attempt.
    context.recoveryUsed = false;
    void flush();
  }

  function sync(revision: number): void {
    const context = contextRef.current;
    if (context === null) {
      return;
    }
    context.revision = revision;
  }

  function waitUntilSaved(): Promise<void> {
    const context = contextRef.current;
    if (context === null || (!context.inFlight && context.pending === null)) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      waitersRef.current.push({ resolve, reject });
    });
  }

  return { state, schedule, retry, sync, waitUntilSaved };
}
