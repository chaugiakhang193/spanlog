import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { failures } from './failures.js';
import {
  B81E44_FAILURE,
  BILLING_LINES,
  ORDER_LINES,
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
