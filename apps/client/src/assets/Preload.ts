/**
 * Loading helpers (docs/design/LOADING.md): a weighted progress tracker for the loading tablet, and idle-time
 * scheduling for the background warm-up.
 */

export type Progress = (frac: number, label?: string) => void;

export interface Job {
  /** Shown on the tablet while this is the first unfinished job. */
  label: string;
  /** Share of the bar (relative to the other jobs). */
  weight: number;
  run: () => Promise<unknown>;
}

/**
 * Runs the jobs side by side, moving the bar as each one finishes. Never rejects, and never waits longer than
 * `timeoutMs`: a slow or broken file must not keep anyone on the loading screen (whatever is late pops in after).
 */
export function runJobs(jobs: Job[], progress: Progress = () => {}, timeoutMs = 20_000): Promise<void> {
  const total = jobs.reduce((n, j) => n + j.weight, 0) || 1;
  let done = 0;
  const finished = new Set<Job>();
  const report = () => progress(done / total, jobs.find((j) => !finished.has(j))?.label);
  report();
  const all = Promise.all(
    jobs.map((j) =>
      Promise.resolve()
        .then(j.run)
        .catch((e) => console.warn(`loading: ${j.label} failed`, e))
        .then(() => {
          finished.add(j);
          done += j.weight;
          report();
        }),
    ),
  ).then(() => {});
  let timer = 0;
  const late = new Promise<void>((r) => {
    timer = window.setTimeout(() => {
      console.warn(`loading: gave up waiting for ${jobs.filter((j) => !finished.has(j)).map((j) => j.label).join(', ')}; the rest loads in the background`);
      r();
    }, timeoutMs);
  });
  return Promise.race([all, late]).finally(() => clearTimeout(timer));
}

export const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Resolves when the browser has a quiet moment (or after `maxMs` at the latest). */
export function idle(maxMs = 200): Promise<void> {
  return new Promise((r) => {
    if ('requestIdleCallback' in window) requestIdleCallback(() => r(), { timeout: maxMs });
    else setTimeout(r, 16);
  });
}

/** Two frames: whatever was just added to the page has been drawn. */
export const twoFrames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
