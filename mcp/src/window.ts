import { plural } from './format.js';
import type { LogLine } from './log-line.js';
import { scanLogFiles } from './scan.js';

export interface TimeWindow {
  minutes: number;
  /** Time of the newest line in the files, as the JSON writer wrote it. */
  newest: string;
  /** Start of the window in milliseconds since the epoch. */
  since: number;
}

/**
 * Finds the last minutes before the newest line in the files. The window ends
 * at the newest line. A log file written days ago still has lines inside it.
 * Returns undefined when the files hold no JSON writer line.
 */
export async function findWindow(
  files: readonly string[],
  minutes: number,
): Promise<TimeWindow | undefined> {
  let newest: string | undefined;
  let newestMs = Number.NEGATIVE_INFINITY;
  await scanLogFiles(files, (line) => {
    const ms = Date.parse(line.time);
    if (ms > newestMs) {
      newestMs = ms;
      newest = line.time;
    }
  });
  if (newest === undefined) {
    return undefined;
  }
  return { minutes, newest, since: newestMs - minutes * 60_000 };
}

/** True when window is undefined or the line is not older than its start. */
export function inWindow(
  line: LogLine,
  window: TimeWindow | undefined,
): boolean {
  return window === undefined || Date.parse(line.time) >= window.since;
}

/** First line of a result limited to a window. */
export function windowLine(window: TimeWindow): string {
  const since = new Date(window.since).toISOString();
  return (
    `Window: ${since} to ${window.newest}, ` +
    `the ${plural(window.minutes, 'minute')} up to the newest line.`
  );
}
