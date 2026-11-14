import type { LogLine } from './log-line.js';

export interface FormatOptions {
  /** Adds the frames of err.stack under the line, each indented by 4 spaces. */
  stack: boolean;
}

/**
 * Formats a line as `{time} {LEVEL} [{service}] req={reqId} {msg}`. The time
 * stays in UTC as the JSON writer wrote it, and msg already names the frame.
 */
export function formatLine(line: LogLine, options: FormatOptions): string[] {
  const level = line.level.toUpperCase().padEnd(5);
  const reqId = line.reqId ?? '-';
  const head = `${line.time} ${level} [${line.service}] req=${reqId} ${line.msg}`;
  return options.stack ? [head, ...stackFrames(line)] : [head];
}

// stackFrames skips the first line of err.stack. That line repeats the error
// name and message. msg already carries both.
function stackFrames(line: LogLine): string[] {
  const stack = line.err?.stack;
  if (stack === undefined) {
    return [];
  }
  return stack
    .split('\n')
    .slice(1)
    .map((frame) => frame.trim())
    .filter((frame) => frame !== '')
    .map((frame) => `    ${frame}`);
}

/**
 * Closing line of a tool result. It counts the entries shown and the malformed
 * lines skipped. A total above the entries shown reads as "2 of 8 lines".
 */
export function countsLine(
  shown: number,
  skipped: number,
  noun = 'line',
  total = shown,
): string {
  const entries =
    total > shown ? `${shown} of ${plural(total, noun)}` : plural(shown, noun);
  return `(${entries}, ${plural(skipped, 'malformed line')} skipped)`;
}

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}
