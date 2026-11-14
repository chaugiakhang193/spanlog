import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { findRequest } from './find-request.js';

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
        service: z
          .string()
          .min(1)
          .optional()
          .describe('Only lines of this service'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (input) => ({
      content: [{ type: 'text', text: await findRequest(files, input) }],
    }),
  );

  return server;
}
