import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseLogLine, type LogLine } from './log-line.js';
import {
  BILLING_LINES,
  ORDER_LINES,
  writeLogFile,
} from './testing/fixtures.js';
import { findWindow, inWindow, windowLine } from './window.js';

function lineAt(time: string): LogLine {
  const parsed = parseLogLine(JSON.stringify({ ...ORDER_LINES[0], time }));
  if (parsed === undefined) {
    throw new Error(`no line at ${time}`);
  }
  return parsed;
}

describe('findWindow', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'spanlog-mcp-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('ends at the newest line of any file, whatever the file order', async () => {
    const later = await writeLogFile(dir, 'billing.log', BILLING_LINES);
    const earlier = await writeLogFile(dir, 'shop.log', ORDER_LINES);

    const window = await findWindow([later, earlier], 90);

    expect(window).toEqual({
      minutes: 90,
      newest: '2026-10-24T15:21:00.000Z',
      since: Date.parse('2026-10-24T13:51:00.000Z'),
    });
  });

  it('keeps the first of two lines that share the newest instant', async () => {
    const file = await writeLogFile(dir, 'tie.log', [
      { ...ORDER_LINES[0], time: '2026-10-24T15:21:00Z' },
      { ...ORDER_LINES[0], time: '2026-10-24T15:21:00.000Z' },
    ]);

    const window = await findWindow([file], 5);

    expect(window?.newest).toBe('2026-10-24T15:21:00Z');
  });

  it('returns undefined for files without a JSON writer line', async () => {
    const file = await writeLogFile(dir, 'app.log', ['server listening', '']);

    await expect(findWindow([file], 5)).resolves.toBeUndefined();
  });
});

describe('inWindow', () => {
  const window = {
    minutes: 1,
    newest: '2026-10-24T15:21:00.000Z',
    since: Date.parse('2026-10-24T15:20:00.000Z'),
  };

  it('keeps a line at the start of the window and drops an older one', () => {
    expect(inWindow(lineAt('2026-10-24T15:20:00.000Z'), window)).toBe(true);
    expect(inWindow(lineAt('2026-10-24T15:19:59.999Z'), window)).toBe(false);
  });

  it('keeps every line without a window', () => {
    expect(inWindow(lineAt('2000-01-01T00:00:00.000Z'), undefined)).toBe(true);
  });
});

describe('windowLine', () => {
  it('names both ends and the minutes', () => {
    expect(
      windowLine({
        minutes: 90,
        newest: '2026-10-24T15:21:00.000Z',
        since: Date.parse('2026-10-24T13:51:00.000Z'),
      }),
    ).toBe(
      'Window: 2026-10-24T13:51:00.000Z to 2026-10-24T15:21:00.000Z, the 90 minutes up to the newest line.',
    );
  });
});
