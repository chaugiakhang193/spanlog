import { countsLine, formatLine, plural } from './format.js';
import type { LogLine } from './log-line.js';
import { insertRanked } from './ranked.js';
import { scanLogFiles } from './scan.js';
import { findWindow, inWindow, windowLine } from './window.js';

export interface FailuresInput {
  sinceMinutes?: number | undefined;
  service?: string | undefined;
  limit?: number | undefined;
}

const DEFAULT_LIMIT = 20;
const MAX_STACK_LINES = 3;

/** Failed lines of one request, seen before the request ended. */
interface Causes {
  withStack: LogLine[];
  /** Lines with a stack past MAX_STACK_LINES. */
  more: number;
  first?: LogLine;
}

interface Failure {
  line: LogLine;
  causes?: Causes | undefined;
}

/**
 * Returns the newest failures, newest first. A failure is a request that ended
 * with FAILED, or a FAILED line with an error stack outside any request.
 */
export async function failures(
  files: readonly string[],
  input: FailuresInput,
): Promise<string> {
  const limit = input.limit ?? DEFAULT_LIMIT;
  const window =
    input.sinceMinutes === undefined
      ? undefined
      : await findWindow(files, input.sinceMinutes);

  const newest: Failure[] = [];
  let total = 0;
  const keep = (failure: Failure) => {
    total += 1;
    insertRanked(newest, failure, limit, (kept) => Date.parse(kept.line.time));
  };

  // open holds the failed lines of each request that has not ended, by
  // requestKey. Every request line of the key clears its entry. A later request
  // with the same reqId starts empty.
  const open = new Map<string, Causes>();
  const { skipped } = await scanLogFiles(files, (line) => {
    if (input.service !== undefined && line.service !== input.service) {
      return;
    }
    const key = requestKey(line);
    if (line.action === 'request') {
      const causes = key === undefined ? undefined : open.get(key);
      if (key !== undefined) {
        open.delete(key);
      }
      if (line.phase === 'FAILED' && inWindow(line, window)) {
        keep({ line, causes });
      }
      return;
    }
    if (line.phase !== 'FAILED') {
      return;
    }
    if (key === undefined) {
      if (line.err?.stack !== undefined && inWindow(line, window)) {
        keep({ line });
      }
      return;
    }
    addCause(open, key, line);
  });

  const header = window === undefined ? [] : [windowLine(window)];
  if (newest.length === 0) {
    const where =
      input.service === undefined ? '' : ` in service ${input.service}`;
    const none = `No failure${where}. ${countsLine(0, skipped, 'failure')}`;
    return [...header, none].join('\n');
  }

  const blocks = newest.map((failure) => blockLines(failure).join('\n'));
  const counts = countsLine(newest.length, skipped, 'failure', total);
  return [...header, blocks.join('\n\n'), counts].join('\n');
}

// requestKey pairs service and reqId. Two services can log the same reqId when
// one calls the other. A block keeps to the lines of one service.
function requestKey(line: LogLine): string | undefined {
  return line.reqId === undefined
    ? undefined
    : `${line.service}\u0000${line.reqId}`;
}

// addCause keeps the first failed line and the first MAX_STACK_LINES lines with
// a stack of a request. Lines past the cap only add to more.
function addCause(open: Map<string, Causes>, key: string, line: LogLine): void {
  let causes = open.get(key);
  if (causes === undefined) {
    causes = { withStack: [], more: 0 };
    open.set(key, causes);
  }
  causes.first ??= line;
  if (line.err?.stack === undefined) {
    return;
  }
  if (causes.withStack.length < MAX_STACK_LINES) {
    causes.withStack.push(line);
  } else {
    causes.more += 1;
  }
}

// blockLines puts the lines that carry a stack before the request line. A
// request without such a line shows its first failed line. A failure outside a
// request shows alone.
function blockLines(failure: Failure): string[] {
  const { line, causes } = failure;
  const own = formatLine(line, { stack: true });
  if (causes === undefined) {
    return own;
  }
  if (causes.withStack.length === 0) {
    const first =
      causes.first === undefined
        ? []
        : formatLine(causes.first, { stack: true });
    return [...first, ...own];
  }
  const shown = causes.withStack.flatMap((cause) =>
    formatLine(cause, { stack: true }),
  );
  if (causes.more > 0) {
    shown.push(
      `    (${plural(causes.more, 'more failed line')} with a stack. ` +
        `find_request with reqId ${line.reqId} shows them.)`,
    );
  }
  return [...shown, ...own];
}
