import { z } from 'zod';

// Fields of a JSON writer line that the tools read. The full shape of the line is
// spec/log-line.schema.json. Fields not listed here are dropped on parse.
const logLineSchema = z.object({
  time: z.iso.datetime(),
  level: z.enum(['debug', 'info', 'warn', 'error']),
  service: z.string(),
  reqId: z.string().min(1).optional(),
  action: z.enum(['request', 'run', 'call', 'query']),
  phase: z.enum(['START', 'DONE', 'SLOW', 'FAILED', 'ABORTED']),
  ms: z.number().optional(),
  err: z
    .object({
      name: z.string().optional(),
      message: z.string(),
      stack: z.string().optional(),
    })
    .optional(),
  msg: z.string(),
});

export type LogLine = z.infer<typeof logLineSchema>;

/**
 * Parses one line of the built-in JSON writer. Returns undefined when the text
 * is not JSON or lacks a field that every line carries.
 */
export function parseLogLine(text: string): LogLine | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  const result = logLineSchema.safeParse(value);
  return result.success ? result.data : undefined;
}
