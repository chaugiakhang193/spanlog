import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { slowest } from './slowest.js';
import {
  BILLING_LINES,
  ORDER_LINES,
  writeLogFile,
} from './testing/fixtures.js';

const JOB =
  '2026-10-24T15:21:00.000Z ERROR [billing] req=- ReportJob.run - run | FAILED 2500ms Error: disk full';
const ORDER_SLOW =
  '2026-10-24T14:15:04.310Z WARN  [shop] req=7f3a9c POST /orders | SLOW 201 1192ms';
const INVOICE_FAILED =
  '2026-10-24T15:20:00.042Z WARN  [billing] req=d5e601 POST /invoices | FAILED 502 42ms';
const INVOICE_RUN =
  '2026-10-24T15:20:00.041Z INFO  [billing] req=d5e601 InvoiceService.create - run | FAILED 39ms tax service unavailable';
const INVOICE_CALL =
  '2026-10-24T15:20:00.040Z ERROR [billing] req=d5e601 InvoiceService.create - call TaxClient.quote | FAILED 38.2ms tax service unavailable';
const ORDER_FAILED =
  '2026-10-24T14:15:04.305Z WARN  [shop] req=b81e44 POST /orders | FAILED 500 5ms';
const ORDER_RUN =
  '2026-10-24T14:15:04.304Z INFO  [shop] req=b81e44 OrderService.handleOrder - run | FAILED 4ms Error: stock not available';
const ORDER_CALL =
  '2026-10-24T14:15:04.304Z ERROR [shop] req=b81e44 OrderService.handleOrder - call InventoryService.reserve | FAILED 3ms Error: stock not available';

describe('slowest', () => {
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

  it('returns every line with a duration, longest first, without stacks', async () => {
    const text = await slowest([file], {});

    expect(text).toBe(
      [
        JOB,
        ORDER_SLOW,
        INVOICE_FAILED,
        INVOICE_RUN,
        INVOICE_CALL,
        ORDER_FAILED,
        ORDER_RUN,
        ORDER_CALL,
        '(8 lines, 0 malformed lines skipped)',
      ].join('\n'),
    );
  });

  it('shows how many lines the limit left out', async () => {
    const text = await slowest([file], { limit: 2 });

    expect(text).toBe(
      [JOB, ORDER_SLOW, '(2 of 8 lines, 0 malformed lines skipped)'].join('\n'),
    );
  });

  it('keeps only the lines of the given action and service', async () => {
    await expect(slowest([file], { action: 'request' })).resolves.toBe(
      [
        ORDER_SLOW,
        INVOICE_FAILED,
        ORDER_FAILED,
        '(3 lines, 0 malformed lines skipped)',
      ].join('\n'),
    );
    await expect(
      slowest([file], { action: 'call', service: 'shop' }),
    ).resolves.toBe(
      [ORDER_CALL, '(1 line, 0 malformed lines skipped)'].join('\n'),
    );
  });

  it('keeps the lines of the last minutes before the newest line', async () => {
    const text = await slowest([file], { sinceMinutes: 60 });

    expect(text).toBe(
      [
        'Window: 2026-10-24T14:21:00.000Z to 2026-10-24T15:21:00.000Z, the 60 minutes up to the newest line.',
        JOB,
        INVOICE_FAILED,
        INVOICE_RUN,
        INVOICE_CALL,
        '(4 lines, 0 malformed lines skipped)',
      ].join('\n'),
    );
  });

  it('says so when no line matches', async () => {
    await expect(
      slowest([file], { action: 'query', service: 'shop' }),
    ).resolves.toBe(
      'No line has a duration in service shop for action query. (0 lines, 0 malformed lines skipped)',
    );
  });
});
