import { countsLine, formatLine } from './format.js';
import type { LogLine } from './log-line.js';
import { scanLogFiles } from './scan.js';

export interface FindRequestInput {
  reqId: string;
  service?: string | undefined;
}

/**
 * Returns every line of one request in file order, with the frames of each
 * error stack. Files are read in the order given with --file.
 */
export async function findRequest(
  files: readonly string[],
  input: FindRequestInput,
): Promise<string> {
  const found: LogLine[] = [];
  const { skipped } = await scanLogFiles(files, (line) => {
    if (line.reqId !== input.reqId) {
      return;
    }
    if (input.service !== undefined && line.service !== input.service) {
      return;
    }
    found.push(line);
  });

  if (found.length === 0) {
    const where =
      input.service === undefined ? '' : ` in service ${input.service}`;
    return `No line has reqId ${input.reqId}${where}. ${countsLine(0, skipped)}`;
  }
  const lines = found.flatMap((line) => formatLine(line, { stack: true }));
  return [...lines, countsLine(found.length, skipped)].join('\n');
}
