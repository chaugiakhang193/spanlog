import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

/** The built CLI. npm test builds it first through the pretest script. */
export const CLI_PATH = fileURLToPath(
  new URL('../../dist/cli.js', import.meta.url),
);

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: number;
  result?: unknown;
  error?: { code: number; message: string };
}

/**
 * Speaks JSON-RPC to the server over its stdin and stdout, one message per
 * line. Responses can arrive in another order than the requests. Each one is
 * matched to its request by id.
 */
export class StdioClient {
  readonly stdoutLines: string[] = [];
  private nextId = 1;
  private readonly pending = new Map<
    number,
    (response: JsonRpcResponse) => void
  >();

  private constructor(private readonly child: ChildProcessWithoutNullStreams) {
    createInterface({ input: child.stdout }).on('line', (text) => {
      this.stdoutLines.push(text);
      const response = JSON.parse(text) as JsonRpcResponse;
      const resolve = this.pending.get(response.id);
      if (resolve !== undefined) {
        this.pending.delete(response.id);
        resolve(response);
      }
    });
  }

  static start(
    args: readonly string[],
    options: { cwd?: string | undefined } = {},
  ): StdioClient {
    const child = spawn(process.execPath, [CLI_PATH, ...args], {
      stdio: ['pipe', 'pipe', 'pipe'],
      ...options,
    });
    return new StdioClient(child);
  }

  request(
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<JsonRpcResponse> {
    const id = this.nextId;
    this.nextId += 1;
    const response = new Promise<JsonRpcResponse>((resolve) => {
      this.pending.set(id, resolve);
    });
    this.send({ jsonrpc: '2.0', id, method, params });
    return response;
  }

  notify(method: string): void {
    this.send({ jsonrpc: '2.0', method });
  }

  async initialize(protocolVersion = '2025-11-25'): Promise<JsonRpcResponse> {
    const response = await this.request('initialize', {
      protocolVersion,
      capabilities: {},
      clientInfo: { name: 'spanlog-mcp-test', version: '0.0.0' },
    });
    this.notify('notifications/initialized');
    return response;
  }

  async close(): Promise<void> {
    if (this.child.exitCode !== null) {
      return;
    }
    const exited = once(this.child, 'exit');
    this.child.kill();
    await exited;
  }

  private send(message: Record<string, unknown>): void {
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }
}
