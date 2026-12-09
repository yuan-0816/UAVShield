/**
 * One percentage for both queues: confirmed bytes over the fixed file size.
 *
 * The upload centre and the local material queue show the same job, so they
 * must never round it differently.
 */
export function uploadPercent(confirmedOffset: number, sizeBytes: number): number {
  if (sizeBytes <= 0) return 0;
  return Math.min(100, Math.round((confirmedOffset / sizeBytes) * 100));
}
