import { describe, expect, it } from 'vitest';

import { createKeyedQueue } from './storedQueue';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

describe('createKeyedQueue (BI-102)', () => {
  it('runs operations for one key one at a time, in call order', async () => {
    const queue = createKeyedQueue();
    const log: string[] = [];
    const gate = deferred();

    const first = queue('a', async () => {
      log.push('first:start');
      await gate.promise;
      log.push('first:end');
    });
    const second = queue('a', async () => {
      log.push('second');
    });
    await Promise.resolve();
    expect(log).toEqual(['first:start']);

    gate.resolve();
    await Promise.all([first, second]);
    expect(log).toEqual(['first:start', 'first:end', 'second']);
  });

  it('runs different keys independently', async () => {
    const queue = createKeyedQueue();
    const gate = deferred();
    const held = queue('a', () => gate.promise);
    const other = await queue('b', async () => 'b ran');
    expect(other).toBe('b ran');
    gate.resolve();
    await held;
  });

  it('passes each operation’s result and rejection to its own caller', async () => {
    const queue = createKeyedQueue();
    const failed = queue('a', async () => {
      throw new Error('boom');
    });
    const next = queue('a', async () => 42);
    await expect(failed).rejects.toThrow('boom');
    await expect(next).resolves.toBe(42);
  });

  it('keeps going after an operation throws synchronously', async () => {
    const queue = createKeyedQueue();
    const failed = queue('a', () => {
      throw new Error('sync boom');
    });
    await expect(failed).rejects.toThrow('sync boom');
    await expect(queue('a', async () => 'after')).resolves.toBe('after');
  });

  it('lets an operation queue another for its key without waiting on it', async () => {
    const queue = createKeyedQueue();
    const log: string[] = [];
    let inner!: Promise<void>;
    await queue('a', async () => {
      inner = queue('a', async () => {
        log.push('inner');
      });
      log.push('outer');
    });
    await inner;
    expect(log).toEqual(['outer', 'inner']);
  });
});
