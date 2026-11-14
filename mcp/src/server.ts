import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { failures } from './failures.js';
import { findRequest } from './find-request.js';
import { slowest } from './slowest.js';

const READ_ONLY = { readOnlyHint: true, openWorldHint: false };

const service = z
  .string()
  .min(1)
  .optional()
  .describe('Only lines of this service');

const sinceMinutes = z
  .number()
  .int()
  .positive()
  .optional()
  .describe('Only the last minutes before the newest line in the files');

function limit(fallback: number) {
  return z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe(`Most entries to return, ${fallback} by default`);
}

/**
 * Builds the server with its tools. The files are fixed for its lifetime. An
 * error thrown by a tool, such as the LogFileError of a missing file, reaches
 * the client as a result with isError set and the error message as its text.
 */
export function createServer(
  files: readonly string[],
  version: string,
): McpServer {
  const server = new McpServer({ name: 'spanlog', version });

  server.registerTool(
    'find_request',
    {
      title: 'Find request',
      description:
        'All lines of one request in the spanlog JSON log, in file order. ' +
        'Lines with an error stack are followed by its frames.',
      inputSchema: z.object({
        reqId: z
          .string()
          .min(1)
          .describe('Request id, the req= value of a line'),
        service,
      }),
      annotations: READ_ONLY,
    },
    async (input) => ({
      content: [{ type: 'text', text: await findRequest(files, input) }],
    }),
  );

  server.registerTool(
    'failures',
    {
      title: 'Failures',
      description:
        'The newest failures in the spanlog JSON log, newest first. A failed ' +
        'request shows up to three of its failed lines that carry an error ' +
        'stack, with the frames, or its first failed line when none has a ' +
        'stack, then the request line. A failed line with a stack outside ' +
        'any request shows alone. Call find_request with the req= value for ' +
        'every line.',
      inputSchema: z.object({ sinceMinutes, service, limit: limit(20) }),
      annotations: READ_ONLY,
    },
    async (input) => ({
      content: [{ type: 'text', text: await failures(files, input) }],
    }),
  );

  server.registerTool(
    'slowest',
    {
      title: 'Slowest',
      description:
        'The lines with the longest duration in the spanlog JSON log, longest ' +
        'first. Every line except START has a duration, failed and aborted ' +
        'ones included.',
      inputSchema: z.object({
        limit: limit(10),
        sinceMinutes,
        service,
        action: z
          .enum(['request', 'run', 'call', 'query'])
          .optional()
          .describe('Only lines of this action'),
      }),
      annotations: READ_ONLY,
    },
    async (input) => ({
      content: [{ type: 'text', text: await slowest(files, input) }],
    }),
  );

  return server;
}
