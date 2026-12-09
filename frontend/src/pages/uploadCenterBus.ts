/**
 * One-way request from the inspection toolbar to the project upload centre.
 *
 * The centre lives in the workspace header, outside the work editor's tree,
 * so the toolbar cannot reach its open state through props. A tiny module
 * level bus keeps that coupling out of both components and lets tests observe
 * the request without mounting the header.
 */
type Listener = () => void;

const listeners = new Set<Listener>();

export function requestOpenUploadCenter(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeOpenUploadCenter(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
