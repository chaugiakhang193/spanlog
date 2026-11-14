import { open } from 'node:fs/promises';
import { parseLogLine, type LogLine } from './log-line.js';

export interface ScanResult {
  /** Non-blank lines that are not lines of the JSON writer. */
  skipped: number;
}

/** A log file given with --file cannot be opened or read. */
export class LogFileError extends Error {
  override name = 'LogFileError';
}

/**
 * Reads the files one line at a time, in the order given, and passes each JSON
 * writer line to visit. The whole file is never held in memory. Each call opens
 * the files again and sees the lines written since the previous call.
 */
export async function scanLogFiles(
  files: readonly string[],
  visit: (line: LogLine) => void,
): Promise<ScanResult> {
  let skipped = 0;
  for (const file of files) {
    try {
      const handle = await open(file, 'r');
      try {
        for await (const text of handle.readLines()) {
          if (text.trim() === '') {
            continue;
          }
          const line = parseLogLine(text);
          if (line === undefined) {
            skipped += 1;
            continue;
          }
          visit(line);
        }
      } finally {
        await handle.close();
      }
    } catch (error) {
      throw new LogFileError(describeReadError(file, error), { cause: error });
    }
  }
  return { skipped };
}

function describeReadError(file: string, error: unknown): string {
  const code = (error as NodeJS.ErrnoException).code;
  if (code === 'ENOENT') {
    return (
      `Log file not found: ${file}. Write the application's JSON lines to this ` +
      `file, for example node server.js > app.log, or start spanlog-mcp with ` +
      `another --file path.`
    );
  }
  const reason = error instanceof Error ? error.message : String(error);
  return `Cannot read log file ${file}: ${reason}`;
}
