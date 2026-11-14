#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { createServer } from './server.js';

const USAGE = `Usage: spanlog-mcp --file <path> [--file <path> ...]

Serves the lines of spanlog JSON log files to an MCP client over stdio.
  --file <path>  a file of JSON writer lines, read again on every tool call
  --help         print this text
  --version      print the version
`;

function packageVersion(): string {
  const raw = readFileSync(new URL('../package.json', import.meta.url), 'utf8');
  return (JSON.parse(raw) as { version: string }).version;
}

// main writes every diagnostic to stderr. Once the server is connected,
// stdout carries JSON-RPC messages only.
async function main(): Promise<void> {
  let parsed;
  try {
    parsed = parseArgs({
      options: {
        file: { type: 'string', multiple: true },
        help: { type: 'boolean' },
        version: { type: 'boolean' },
      },
    });
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n\n${USAGE}`);
    process.exitCode = 2;
    return;
  }

  const { values } = parsed;
  if (values.help === true) {
    process.stdout.write(USAGE);
    return;
  }
  const version = packageVersion();
  if (values.version === true) {
    process.stdout.write(`${version}\n`);
    return;
  }
  if (values.file === undefined || values.file.length === 0) {
    process.stderr.write(`spanlog-mcp needs at least one --file.\n\n${USAGE}`);
    process.exitCode = 2;
    return;
  }

  const files = values.file.map((file) => resolve(file));
  const server = createServer(files, version);
  await server.connect(new StdioServerTransport());
  process.stderr.write(`spanlog-mcp ${version} reading ${files.join(', ')}\n`);
}

await main();
