import { describe, expect, it } from 'vitest';
import { countsLine, formatLine } from './format.js';
import { parseLogLine, type LogLine } from './log-line.js';
import { ORDER_LINES } from './testing/fixtures.js';

function line(index: number): LogLine {
  const parsed = parseLogLine(JSON.stringify(ORDER_LINES[index]));
  if (parsed === undefined) {
    throw new Error(`ORDER_LINES[${index}] is not a JSON writer line`);
  }
  return parsed;
}

describe('formatLine', () => {
  it('writes time, padded level, service, reqId and msg', () => {
    expect(formatLine(line(0), { stack: false })).toEqual([
      '2026-10-24T14:15:03.118Z INFO  [shop] req=7f3a9c POST /orders | START',
    ]);
  });

  it('adds the stack frames after the first stack line when asked', () => {
    expect(formatLine(line(2), { stack: true })).toEqual([
      '2026-10-24T14:15:04.304Z ERROR [shop] req=b81e44 OrderService.handleOrder - call InventoryService.reserve | FAILED 3ms Error: stock not available',
      '    at InventoryService.reserve (file:///app/src/inventory.service.js:12:11)',
      '    at async OrderService.handleOrder (file:///app/src/order.service.js:20:5)',
    ]);
  });

  it('leaves the stack out when not asked', () => {
    expect(formatLine(line(2), { stack: false })).toHaveLength(1);
  });

  it('writes req=- for a line outside a request', () => {
    const outside = parseLogLine(
      '{"time":"2026-10-24T14:15:03.118Z","level":"info","service":"worker","scope":"Job","method":"run","action":"run","phase":"START","msg":"Job.run - run | START"}',
    );
    expect(outside).toBeDefined();
    expect(formatLine(outside as LogLine, { stack: true })).toEqual([
      '2026-10-24T14:15:03.118Z INFO  [worker] req=- Job.run - run | START',
    ]);
  });
});

describe('countsLine', () => {
  it('uses the singular for one', () => {
    expect(countsLine(1, 1)).toBe('(1 line, 1 malformed line skipped)');
  });

  it('uses the plural otherwise', () => {
    expect(countsLine(0, 2)).toBe('(0 lines, 2 malformed lines skipped)');
  });

  it('names the entries and the total the limit left out', () => {
    expect(countsLine(2, 0, 'failure', 5)).toBe(
      '(2 of 5 failures, 0 malformed lines skipped)',
    );
    expect(countsLine(1, 0, 'failure', 1)).toBe(
      '(1 failure, 0 malformed lines skipped)',
    );
  });
});
