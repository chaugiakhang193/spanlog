import { countsLine, formatLine } from './format.js';
import type { LogLine } from './log-line.js';
import { insertRanked } from './ranked.js';
import { scanLogFiles } from './scan.js';
import { findWindow, inWindow, windowLine } from './window.js';

export interface SlowestInput {
  limit?: number | undefined;
  sinceMinutes?: number | undefined;
  service?: string | undefined;
  action?: LogLine['action'] | undefined;
}

const DEFAULT_LIMIT = 10;

/**
 * Returns the lines with the largest ms, largest first. Every phase except
 * START carries ms. Equal durations keep file order.
 */
export async function slowest(
  files: readonly string[],
  input: SlowestInput,
): Promise<string> {
  const limit = input.limit ?? DEFAULT_LIMIT;
  const window =
    input.sinceMinutes === undefined
      ? undefined
      : await findWindow(files, input.sinceMinutes);

  const top: LogLine[] = [];
  let total = 0;
  const { skipped } = await scanLogFiles(files, (line) => {
    if (line.ms === undefined || !inWindow(line, window)) {
      return;
    }
    if (input.service !== undefined && line.service !== input.service) {
      return;
    }
    if (input.action !== undefined && line.action !== input.action) {
      return;
    }
    total += 1;
    insertRanked(top, line, limit, (timed) => timed.ms ?? 0);
  });

  const header = window === undefined ? [] : [windowLine(window)];
  if (top.length === 0) {
    const service =
      input.service === undefined ? '' : ` in service ${input.service}`;
    const action =
      input.action === undefined ? '' : ` for action ${input.action}`;
    const none = `No line has a duration${service}${action}. ${countsLine(0, skipped)}`;
    return [...header, none].join('\n');
  }
  const lines = top.flatMap((line) => formatLine(line, { stack: false }));
  return [
    ...header,
    ...lines,
    countsLine(top.length, skipped, 'line', total),
  ].join('\n');
}
