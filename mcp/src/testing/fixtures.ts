import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

interface RenderCase {
  name: string;
  event: { time: string };
  expect: { level: string; msg: string; fields: Record<string, unknown> };
}

const cases = JSON.parse(
  readFileSync(new URL('../../../spec/cases.json', import.meta.url), 'utf8'),
) as { render: RenderCase[] };

/**
 * The line the built-in JSON writer writes for each render case of
 * spec/cases.json: time, level, the fields, then msg.
 */
export function specLines(): { name: string; text: string }[] {
  return cases.render.map((testCase) => ({
    name: testCase.name,
    text: JSON.stringify({
      time: testCase.event.time,
      level: testCase.expect.level,
      ...testCase.expect.fields,
      msg: testCase.expect.msg,
    }),
  }));
}

export const STACK =
  'Error: stock not available\n' +
  '    at InventoryService.reserve (file:///app/src/inventory.service.js:12:11)\n' +
  '    at async OrderService.handleOrder (file:///app/src/order.service.js:20:5)';

/** Two requests of the shop service whose lines interleave in the file. */
export const ORDER_LINES: Record<string, unknown>[] = [
  {
    time: '2026-10-24T14:15:03.118Z',
    level: 'info',
    service: 'shop',
    reqId: '7f3a9c',
    action: 'request',
    target: 'POST /orders',
    phase: 'START',
    msg: 'POST /orders | START',
  },
  {
    time: '2026-10-24T14:15:04.300Z',
    level: 'info',
    service: 'shop',
    reqId: 'b81e44',
    action: 'request',
    target: 'POST /orders',
    phase: 'START',
    msg: 'POST /orders | START',
  },
  {
    time: '2026-10-24T14:15:04.304Z',
    level: 'error',
    service: 'shop',
    reqId: 'b81e44',
    scope: 'OrderService',
    method: 'handleOrder',
    action: 'call',
    target: 'InventoryService.reserve',
    phase: 'FAILED',
    ms: 3,
    err: { name: 'Error', message: 'stock not available', stack: STACK },
    msg: 'OrderService.handleOrder - call InventoryService.reserve | FAILED 3ms Error: stock not available',
  },
  {
    time: '2026-10-24T14:15:04.304Z',
    level: 'info',
    service: 'shop',
    reqId: 'b81e44',
    scope: 'OrderService',
    method: 'handleOrder',
    action: 'run',
    phase: 'FAILED',
    ms: 4,
    err: { name: 'Error', message: 'stock not available' },
    msg: 'OrderService.handleOrder - run | FAILED 4ms Error: stock not available',
  },
  {
    time: '2026-10-24T14:15:04.305Z',
    level: 'warn',
    service: 'shop',
    reqId: 'b81e44',
    action: 'request',
    target: 'POST /orders',
    phase: 'FAILED',
    ms: 5,
    status: 500,
    msg: 'POST /orders | FAILED 500 5ms',
  },
  {
    time: '2026-10-24T14:15:04.310Z',
    level: 'warn',
    service: 'shop',
    reqId: '7f3a9c',
    action: 'request',
    target: 'POST /orders',
    phase: 'SLOW',
    ms: 1192,
    status: 201,
    msg: 'POST /orders | SLOW 201 1192ms',
  },
];

/** What find_request returns for b81e44 in a file of ORDER_LINES. */
export const B81E44_LINES = [
  '2026-10-24T14:15:04.300Z INFO  [shop] req=b81e44 POST /orders | START',
  '2026-10-24T14:15:04.304Z ERROR [shop] req=b81e44 OrderService.handleOrder - call InventoryService.reserve | FAILED 3ms Error: stock not available',
  '    at InventoryService.reserve (file:///app/src/inventory.service.js:12:11)',
  '    at async OrderService.handleOrder (file:///app/src/order.service.js:20:5)',
  '2026-10-24T14:15:04.304Z INFO  [shop] req=b81e44 OrderService.handleOrder - run | FAILED 4ms Error: stock not available',
  '2026-10-24T14:15:04.305Z WARN  [shop] req=b81e44 POST /orders | FAILED 500 5ms',
];

/**
 * Failures of the billing service an hour after ORDER_LINES. The call of d5e601
 * throws a string and leaves no stack. ReportJob runs outside any request.
 */
export const BILLING_LINES: Record<string, unknown>[] = [
  {
    time: '2026-10-24T15:20:00.000Z',
    level: 'info',
    service: 'billing',
    reqId: 'd5e601',
    action: 'request',
    target: 'POST /invoices',
    phase: 'START',
    msg: 'POST /invoices | START',
  },
  {
    time: '2026-10-24T15:20:00.040Z',
    level: 'error',
    service: 'billing',
    reqId: 'd5e601',
    scope: 'InvoiceService',
    method: 'create',
    action: 'call',
    target: 'TaxClient.quote',
    phase: 'FAILED',
    ms: 38.2,
    err: { message: 'tax service unavailable' },
    msg: 'InvoiceService.create - call TaxClient.quote | FAILED 38.2ms tax service unavailable',
  },
  {
    time: '2026-10-24T15:20:00.041Z',
    level: 'info',
    service: 'billing',
    reqId: 'd5e601',
    scope: 'InvoiceService',
    method: 'create',
    action: 'run',
    phase: 'FAILED',
    ms: 39,
    err: { message: 'tax service unavailable' },
    msg: 'InvoiceService.create - run | FAILED 39ms tax service unavailable',
  },
  {
    time: '2026-10-24T15:20:00.042Z',
    level: 'warn',
    service: 'billing',
    reqId: 'd5e601',
    action: 'request',
    target: 'POST /invoices',
    phase: 'FAILED',
    ms: 42,
    status: 502,
    msg: 'POST /invoices | FAILED 502 42ms',
  },
  {
    time: '2026-10-24T15:21:00.000Z',
    level: 'error',
    service: 'billing',
    scope: 'ReportJob',
    method: 'run',
    action: 'run',
    phase: 'FAILED',
    ms: 2500,
    err: {
      name: 'Error',
      message: 'disk full',
      stack:
        'Error: disk full\n' +
        '    at ReportJob.run (file:///app/src/report.job.js:8:13)',
    },
    msg: 'ReportJob.run - run | FAILED 2500ms Error: disk full',
  },
];

/**
 * The block of b81e44 in what failures returns for a file of ORDER_LINES. It is
 * B81E44_LINES without the START line and the outer run line.
 */
export const B81E44_FAILURE = [
  ...B81E44_LINES.slice(1, 4),
  ...B81E44_LINES.slice(5),
];

/** Writes the lines to a file in dir, one per line, and returns its path. */
export async function writeLogFile(
  dir: string,
  name: string,
  lines: readonly (string | Record<string, unknown>)[],
): Promise<string> {
  const path = join(dir, name);
  const texts = lines.map((line) =>
    typeof line === 'string' ? line : JSON.stringify(line),
  );
  await writeFile(path, texts.map((text) => `${text}\n`).join(''), 'utf8');
  return path;
}
