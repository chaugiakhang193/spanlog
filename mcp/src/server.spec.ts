import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  B81E44_FAILURE,
  B81E44_LINES,
  ORDER_LINES,
  writeLogFile,
} from './testing/fixtures.js';
import { CLI_PATH, StdioClient } from './testing/stdio-client.js';

interface ToolResult {
  content: { type: string; text: string }[];
  isError?: boolean;
}

const packageJson = JSON.parse(
  await readFile(new URL('../package.json', import.meta.url), 'utf8'),
) as { version: string };

describe('spanlog-mcp over stdio', () => {
  let dir: string;
  let client: StdioClient | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'spanlog-mcp-'));
  });

  afterEach(async () => {
    await client?.close();
    client = undefined;
    await rm(dir, { recursive: true, force: true });
  });

  async function startWith(file: string): Promise<StdioClient> {
    client = StdioClient.start(['--file', file]);
    await client.initialize();
    return client;
  }

  it('answers initialize with its name and the package version', async () => {
    const file = await writeLogFile(dir, 'app.log', ORDER_LINES);
    client = StdioClient.start(['--file', file]);

    const response = await client.initialize('2025-11-25');

    expect(response.result).toMatchObject({
      protocolVersion: '2025-11-25',
      capabilities: { tools: {} },
      serverInfo: { name: 'spanlog', version: packageJson.version },
    });
  });

  it('answers a newer protocol version with the latest one it supports', async () => {
    const file = await writeLogFile(dir, 'app.log', ORDER_LINES);
    client = StdioClient.start(['--file', file]);

    const response = await client.initialize('2026-07-28');

    expect(response.result).toMatchObject({ protocolVersion: '2025-11-25' });
  });

  it('lists the three read-only tools', async () => {
    const server = await startWith(
      await writeLogFile(dir, 'app.log', ORDER_LINES),
    );

    const response = await server.request('tools/list');

    const readOnly = { readOnlyHint: true, openWorldHint: false };
    expect(response.result).toMatchObject({
      tools: [
        {
          name: 'find_request',
          inputSchema: { type: 'object', required: ['reqId'] },
          annotations: readOnly,
        },
        {
          name: 'failures',
          inputSchema: {
            type: 'object',
            properties: {
              sinceMinutes: { type: 'integer' },
              service: { type: 'string' },
              limit: { type: 'integer', minimum: 1, maximum: 100 },
            },
          },
          annotations: readOnly,
        },
        {
          name: 'slowest',
          inputSchema: {
            type: 'object',
            properties: {
              action: { enum: ['request', 'run', 'call', 'query'] },
            },
          },
          annotations: readOnly,
        },
      ],
    });
  });

  it('returns the lines of a request through tools/call', async () => {
    const server = await startWith(
      await writeLogFile(dir, 'app.log', ORDER_LINES),
    );

    const response = await server.request('tools/call', {
      name: 'find_request',
      arguments: { reqId: 'b81e44' },
    });

    const result = response.result as ToolResult;
    expect(result.isError).toBeUndefined();
    expect(result.content).toEqual([
      {
        type: 'text',
        text: [...B81E44_LINES, '(4 lines, 0 malformed lines skipped)'].join(
          '\n',
        ),
      },
    ]);
  });

  it('returns the failures and the slowest lines through tools/call', async () => {
    const server = await startWith(
      await writeLogFile(dir, 'app.log', ORDER_LINES),
    );

    const failed = await server.request('tools/call', {
      name: 'failures',
      arguments: {},
    });
    const slow = await server.request('tools/call', {
      name: 'slowest',
      arguments: { limit: 1 },
    });

    expect((failed.result as ToolResult).content[0]?.text).toBe(
      [...B81E44_FAILURE, '(1 failure, 0 malformed lines skipped)'].join('\n'),
    );
    expect((slow.result as ToolResult).content[0]?.text).toBe(
      [
        '2026-10-24T14:15:04.310Z WARN  [shop] req=7f3a9c POST /orders | SLOW 201 1192ms',
        '(1 of 4 lines, 0 malformed lines skipped)',
      ].join('\n'),
    );
  });

  it('returns isError for a limit above 100', async () => {
    const server = await startWith(
      await writeLogFile(dir, 'app.log', ORDER_LINES),
    );

    const response = await server.request('tools/call', {
      name: 'slowest',
      arguments: { limit: 101 },
    });

    expect((response.result as ToolResult).isError).toBe(true);
  });

  it('returns isError for a sinceMinutes that is not positive', async () => {
    const server = await startWith(
      await writeLogFile(dir, 'app.log', ORDER_LINES),
    );

    const negative = await server.request('tools/call', {
      name: 'failures',
      arguments: { sinceMinutes: -1 },
    });
    const zero = await server.request('tools/call', {
      name: 'failures',
      arguments: { sinceMinutes: 0 },
    });

    expect((negative.result as ToolResult).isError).toBe(true);
    expect((zero.result as ToolResult).isError).toBe(true);
  });

  it('answers a reqId shorter than five characters', async () => {
    const server = await startWith(
      await writeLogFile(dir, 'app.log', ORDER_LINES),
    );

    const response = await server.request('tools/call', {
      name: 'find_request',
      arguments: { reqId: 'r-12' },
    });

    const result = response.result as ToolResult;
    expect(result.isError).toBeUndefined();
    expect(result.content[0]?.text).toContain('No line has reqId r-12.');
  });

  it('returns isError with the path when the log file is missing', async () => {
    const missing = join(dir, 'missing.log');
    const server = await startWith(missing);

    const response = await server.request('tools/call', {
      name: 'find_request',
      arguments: { reqId: 'b81e44' },
    });

    const result = response.result as ToolResult;
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain(
      `Log file not found: ${missing}.`,
    );
  });

  it('keeps serving after a call with an empty reqId', async () => {
    const server = await startWith(
      await writeLogFile(dir, 'app.log', ORDER_LINES),
    );

    const invalid = await server.request('tools/call', {
      name: 'find_request',
      arguments: { reqId: '' },
    });
    const valid = await server.request('tools/call', {
      name: 'find_request',
      arguments: { reqId: '7f3a9c' },
    });

    expect((invalid.result as ToolResult).isError).toBe(true);
    expect((valid.result as ToolResult).isError).toBeUndefined();
  });

  it('reports a missing relative --file with its resolved path', async () => {
    client = StdioClient.start(['--file', 'gone.log'], { cwd: dir });
    await client.initialize();

    const response = await client.request('tools/call', {
      name: 'find_request',
      arguments: { reqId: 'b81e44' },
    });

    const result = response.result as ToolResult;
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain(
      `Log file not found: ${join(dir, 'gone.log')}`,
    );
  });

  it('writes only JSON-RPC messages to stdout', async () => {
    const server = await startWith(
      await writeLogFile(dir, 'app.log', ORDER_LINES),
    );
    await server.request('tools/list');

    for (const text of server.stdoutLines) {
      expect(JSON.parse(text)).toMatchObject({ jsonrpc: '2.0' });
    }
  });
});

describe('spanlog-mcp arguments', () => {
  it('exits with code 2 and the usage on stderr without --file', () => {
    const run = spawnSync(process.execPath, [CLI_PATH], { encoding: 'utf8' });

    expect(run.status).toBe(2);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('spanlog-mcp needs at least one --file.');
    expect(run.stderr).toContain('Usage: spanlog-mcp --file <path>');
  });

  it('exits with code 2 on an unknown option', () => {
    const run = spawnSync(process.execPath, [CLI_PATH, '--files', 'app.log'], {
      encoding: 'utf8',
    });

    expect(run.status).toBe(2);
    expect(run.stderr).toContain("Unknown option '--files'");
  });

  it('prints the version', () => {
    const run = spawnSync(process.execPath, [CLI_PATH, '--version'], {
      encoding: 'utf8',
    });

    expect(run.status).toBe(0);
    expect(run.stdout).toBe(`${packageJson.version}\n`);
  });

  it('prints the usage on --help', () => {
    const run = spawnSync(process.execPath, [CLI_PATH, '--help'], {
      encoding: 'utf8',
    });

    expect(run.status).toBe(0);
    expect(run.stdout).toContain('Usage: spanlog-mcp --file <path>');
    expect(run.stdout).toContain('--file <path>  a file of JSON writer lines');
  });
});
