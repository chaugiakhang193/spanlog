import { chmod, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { failures } from './failures.js';
import {
  B81E44_FAILURE,
  BILLING_LINES,
  ORDER_LINES,
  STACK,
  writeLogFile,
} from './testing/fixtures.js';

const JOB_BLOCK = [
  '2026-10-24T15:21:00.000Z ERROR [billing] req=- ReportJob.run - run | FAILED 2500ms Error: disk full',
  '    at ReportJob.run (file:///app/src/report.job.js:8:13)',
];

const D5E601_BLOCK = [
  '2026-10-24T15:20:00.040Z ERROR [billing] req=d5e601 InvoiceService.create - call TaxClient.quote | FAILED 38.2ms tax service unavailable',
  '2026-10-24T15:20:00.042Z WARN  [billing] req=d5e601 POST /invoices | FAILED 502 42ms',
];

function failingRequests(count: number): Record<string, unknown>[] {
  const base = Date.parse('2026-10-24T15:00:00.000Z');
  const lines: Record<string, unknown>[] = [];
  for (let index = 0; index < count; index += 1) {
    const time = new Date(base + index * 1000).toISOString();
    lines.push({
      time,
      level: 'warn',
      service: 'shop',
      reqId: `f${String(index).padStart(2, '0')}`,
      action: 'request',
      target: 'POST /orders',
      phase: 'FAILED',
      ms: 5,
      status: 500,
      msg: 'POST /orders | FAILED 500 5ms',
    });
  }
  return lines;
}

describe('failures', () => {
  let dir: string;
  let file: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'spanlog-mcp-'));
    file = await writeLogFile(dir, 'app.log', [
      ...ORDER_LINES,
      ...BILLING_LINES,
    ]);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('returns twenty failures by default', async () => {
    const file = await writeLogFile(dir, 'many.log', failingRequests(21));

    const text = await failures([file], {});

    const shown = text
      .split('\n')
      .filter((line) => line.includes('| FAILED 500 5ms'));
    expect(shown).toHaveLength(20);
    expect(text.split('\n').at(-1)).toBe(
      '(20 of 21 failures, 0 malformed lines skipped)',
    );
  });

  it('shows no cause from the lines before the first failure of a request', async () => {
    const file = await writeLogFile(dir, 'cause.log', [
      {
        time: '2026-10-24T15:20:00.000Z',
        level: 'info',
        service: 'shop',
        reqId: 'rc2',
        action: 'request',
        target: 'POST /x',
        phase: 'START',
        msg: 'POST /x | START',
      },
      {
        time: '2026-10-24T15:20:00.010Z',
        level: 'info',
        service: 'shop',
        reqId: 'rc2',
        scope: 'OrderService',
        method: 'handle',
        action: 'call',
        target: 'B.c',
        phase: 'DONE',
        ms: 2,
        msg: 'OrderService.handle - call B.c | DONE 2ms',
      },
      {
        time: '2026-10-24T15:20:00.020Z',
        level: 'warn',
        service: 'shop',
        reqId: 'rc2',
        action: 'request',
        target: 'POST /x',
        phase: 'FAILED',
        ms: 20,
        status: 500,
        msg: 'POST /x | FAILED 500 20ms',
      },
    ]);

    const text = await failures([file], {});

    expect(text).toBe(
      [
        '2026-10-24T15:20:00.020Z WARN  [shop] req=rc2 POST /x | FAILED 500 20ms',
        '(1 failure, 0 malformed lines skipped)',
      ].join('\n'),
    );
  });

  it('leaves a failure outside any request out of the window', async () => {
    const file = await writeLogFile(dir, 'old.log', [
      {
        time: '2026-10-24T10:00:00.000Z',
        level: 'error',
        service: 'shop',
        scope: 'ReportJob',
        method: 'run',
        action: 'run',
        phase: 'FAILED',
        ms: 2500,
        err: { name: 'Error', message: 'disk full', stack: STACK },
        msg: 'ReportJob.run - run | FAILED 2500ms Error: disk full',
      },
      {
        time: '2026-10-24T15:21:00.000Z',
        level: 'info',
        service: 'shop',
        action: 'request',
        target: 'POST /orders',
        phase: 'DONE',
        ms: 5,
        status: 201,
        msg: 'POST /orders | DONE 201 5ms',
      },
    ]);

    const text = await failures([file], { sinceMinutes: 1 });

    expect(text).toBe(
      [
        'Window: 2026-10-24T15:20:00.000Z to 2026-10-24T15:21:00.000Z, the 1 minute up to the newest line.',
        'No failure. (0 failures, 0 malformed lines skipped)',
      ].join('\n'),
    );
  });

  it('reads a file that only allows reading', async () => {
    const file = await writeLogFile(dir, 'readonly.log', ORDER_LINES);
    await chmod(file, 0o444);

    try {
      const text = await failures([file], {});

      expect(text.split('\n').at(-1)).toBe(
        '(1 failure, 0 malformed lines skipped)',
      );
    } finally {
      await chmod(file, 0o644);
    }
  });

  it('returns one block per failure, newest first', async () => {
    const text = await failures([file], {});

    expect(text).toBe(
      [
        ...JOB_BLOCK,
        '',
        ...D5E601_BLOCK,
        '',
        ...B81E44_FAILURE,
        '(3 failures, 0 malformed lines skipped)',
      ].join('\n'),
    );
  });

  it('shows how many failures the limit left out', async () => {
    const text = await failures([file], { limit: 1 });

    expect(text).toBe(
      [...JOB_BLOCK, '(1 of 3 failures, 0 malformed lines skipped)'].join('\n'),
    );
  });

  it('keeps the failures of the last minutes before the newest line', async () => {
    const text = await failures([file], { sinceMinutes: 60 });

    expect(text).toBe(
      [
        'Window: 2026-10-24T14:21:00.000Z to 2026-10-24T15:21:00.000Z, the 60 minutes up to the newest line.',
        ...JOB_BLOCK,
        '',
        ...D5E601_BLOCK,
        '(2 failures, 0 malformed lines skipped)',
      ].join('\n'),
    );
  });

  it('keeps only the failures of the given service', async () => {
    const text = await failures([file], { service: 'shop' });

    expect(text).toBe(
      [...B81E44_FAILURE, '(1 failure, 0 malformed lines skipped)'].join('\n'),
    );
  });

  it('leaves out failed lines of another service with the same reqId', async () => {
    const worker = {
      ...ORDER_LINES[2],
      service: 'worker',
      msg: 'Worker.reserve - call Stock.take | FAILED 1ms Error: stock not available',
    };
    const mixed = await writeLogFile(dir, 'mixed.log', [
      ...ORDER_LINES.slice(0, 2),
      worker,
      ...ORDER_LINES.slice(2),
    ]);

    const text = await failures([mixed], {});

    expect(text).toBe(
      [...B81E44_FAILURE, '(1 failure, 0 malformed lines skipped)'].join('\n'),
    );
  });

  it('measures the window from the newest line of every service', async () => {
    const text = await failures([file], { sinceMinutes: 1, service: 'shop' });

    expect(text).toBe(
      [
        'Window: 2026-10-24T15:20:00.000Z to 2026-10-24T15:21:00.000Z, the 1 minute up to the newest line.',
        'No failure in service shop. (0 failures, 0 malformed lines skipped)',
      ].join('\n'),
    );
  });

  it('keeps the causes of each request when a reqId comes back', async () => {
    const retry = { service: 'shop', reqId: 'b81e44', target: 'POST /orders' };
    const retried = await writeLogFile(dir, 'retry.log', [
      ...ORDER_LINES,
      {
        ...retry,
        time: '2026-10-24T14:16:00.000Z',
        level: 'info',
        action: 'request',
        phase: 'START',
        msg: 'POST /orders | START',
      },
      {
        ...retry,
        time: '2026-10-24T14:16:00.020Z',
        level: 'error',
        scope: 'OrderService',
        method: 'handleOrder',
        action: 'call',
        target: 'InventoryService.reserve',
        phase: 'FAILED',
        ms: 20,
        err: { message: 'stock check timed out' },
        msg: 'OrderService.handleOrder - call InventoryService.reserve | FAILED 20ms stock check timed out',
      },
      {
        ...retry,
        time: '2026-10-24T14:16:00.021Z',
        level: 'warn',
        action: 'request',
        phase: 'FAILED',
        ms: 21,
        status: 500,
        msg: 'POST /orders | FAILED 500 21ms',
      },
    ]);

    const text = await failures([retried], {});

    expect(text).toBe(
      [
        '2026-10-24T14:16:00.020Z ERROR [shop] req=b81e44 OrderService.handleOrder - call InventoryService.reserve | FAILED 20ms stock check timed out',
        '2026-10-24T14:16:00.021Z WARN  [shop] req=b81e44 POST /orders | FAILED 500 21ms',
        '',
        ...B81E44_FAILURE,
        '(2 failures, 0 malformed lines skipped)',
      ].join('\n'),
    );
  });

  it('shows at most three lines with a stack per request', async () => {
    const calls = [1, 2, 3, 4, 5].map((ms) => ({
      ...ORDER_LINES[2],
      reqId: 'e7c2a0',
      ms,
      msg: `OrderService.handleOrder - call InventoryService.reserve | FAILED ${ms}ms Error: stock not available`,
    }));
    const busy = await writeLogFile(dir, 'busy.log', [
      { ...ORDER_LINES[1], reqId: 'e7c2a0' },
      ...calls,
      { ...ORDER_LINES[4], reqId: 'e7c2a0' },
    ]);

    const text = await failures([busy], {});

    const shown = [1, 2, 3].flatMap((ms) => [
      `2026-10-24T14:15:04.304Z ERROR [shop] req=e7c2a0 OrderService.handleOrder - call InventoryService.reserve | FAILED ${ms}ms Error: stock not available`,
      '    at InventoryService.reserve (file:///app/src/inventory.service.js:12:11)',
      '    at async OrderService.handleOrder (file:///app/src/order.service.js:20:5)',
    ]);
    expect(text).toBe(
      [
        ...shown,
        '    (2 more failed lines with a stack. find_request with reqId e7c2a0 shows them.)',
        '2026-10-24T14:15:04.305Z WARN  [shop] req=e7c2a0 POST /orders | FAILED 500 5ms',
        '(1 failure, 0 malformed lines skipped)',
      ].join('\n'),
    );
  });

  it('says so when there is no failure', async () => {
    const quiet = await writeLogFile(dir, 'quiet.log', [
      ...ORDER_LINES.slice(0, 1),
      ...ORDER_LINES.slice(5),
      'server listening on 3000',
    ]);

    await expect(failures([quiet], {})).resolves.toBe(
      'No failure. (0 failures, 1 malformed line skipped)',
    );
  });
});
