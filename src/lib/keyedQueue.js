// Runs async work one at a time per key (e.g. per estate), in this process.
// Keeps 12 reports arriving together from racing each other and from each holding a
// database connection while they wait for the same Postgres advisory lock.

const tails = new Map();

/**
 * @template T
 * @param {string} key
 * @param {() => Promise<T>} task
 * @returns {Promise<T>}
 */
export function runExclusive(key, task) {
  const previous = tails.get(key) ?? Promise.resolve();
  const run = previous.then(task, task);
  const tail = run.catch(() => {});
  tails.set(key, tail);
  tail.then(() => {
    if (tails.get(key) === tail) tails.delete(key);
  });
  return run;
}
