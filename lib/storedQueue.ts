/**
 * blastimage — per-key operation queue (BI-102)
 *
 * Runs async operations one at a time per key, in call order, while different
 * keys run independently. `useWorkspace` keys it by project id so that writes to
 * a project's stored copy (a commit's save, a closed project's load→save) and a
 * reopen's load cannot interleave and overwrite each other.
 *
 * An operation that throws or rejects does not stall the key: the next one still
 * runs, and the caller of the failed one gets its rejection. An operation must
 * not wait on another operation for its own key, which would deadlock. Starting
 * one without awaiting it is fine (it runs after the current one).
 */

export type KeyedQueue = <T>(key: string, op: () => Promise<T>) => Promise<T>;

export function createKeyedQueue(): KeyedQueue {
  // The settled tail of each key's chain. It never rejects, so a failed
  // operation does not stop the next one from starting.
  const tails = new Map<string, Promise<void>>();
  return <T>(key: string, op: () => Promise<T>): Promise<T> => {
    const result = (tails.get(key) ?? Promise.resolve()).then(op);
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    tails.set(key, tail);
    // Drop an idle key, unless a later operation has already queued behind it.
    void tail.then(() => {
      if (tails.get(key) === tail) tails.delete(key);
    });
    return result;
  };
}
