export type WorkerCloseHandle = {
  close(): Promise<unknown>;
};

/**
 * Close worker handles sequentially so one failed close never prevents the
 * remaining workers from releasing their resources.
 */
export async function closeWorkerHandles<T extends WorkerCloseHandle>(
  handles: readonly (readonly [string, T | null])[],
  onError: (name: string, error: unknown) => void,
): Promise<void> {
  for (const [name, worker] of handles) {
    if (!worker) continue;
    try {
      await worker.close();
    } catch (error) {
      onError(name, error);
    }
  }
}
