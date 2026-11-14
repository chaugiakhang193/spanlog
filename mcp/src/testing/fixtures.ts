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
