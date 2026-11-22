import { appendFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findRequest } from './find-request.js';
import { LogFileError } from './scan.js';
import { B81E44_LINES, ORDER_LINES, writeLogFile } from './testing/fixtures.js';

describe('findRequest', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'spanlog-mcp-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('returns the lines of one request in file order with the stack frames', async () => {
    const file = await writeLogFile(dir, 'app.log', ORDER_LINES);

    const text = await findRequest([file], { reqId: 'b81e44' });

    expect(text).toBe(
      [...B81E44_LINES, '(4 lines, 0 malformed lines skipped)'].join('\n'),
    );
  });

  it('skips blank lines and counts malformed ones', async () => {
    const file = await writeLogFile(dir, 'app.log', [
      'server listening on 3000',
      '',
      ...ORDER_LINES,
      '{"level":30,"msg":"pino line"}',
    ]);

    const text = await findRequest([file], { reqId: 'b81e44' });

    expect(text.split('\n').at(-1)).toBe(
      '(4 lines, 2 malformed lines skipped)',
    );
  });

  it('does not count a line of spaces as malformed', async () => {
    const file = await writeLogFile(dir, 'spaces.log', [
      '   ',
      ...ORDER_LINES.slice(4, 5),
    ]);

    const text = await findRequest([file], { reqId: 'b81e44' });

    expect(text.split('\n').at(-1)).toBe('(1 line, 0 malformed lines skipped)');
  });

  it('does not match a reqId that only extends another one', async () => {
    const file = await writeLogFile(dir, 'prefix.log', [
      { ...ORDER_LINES[0], reqId: 'req-1' },
      { ...ORDER_LINES[0], time: '2026-10-24T14:15:03.119Z', reqId: 'req-12' },
    ]);

    const text = await findRequest([file], { reqId: 'req-1' });

    expect(text).toBe(
      [
        '2026-10-24T14:15:03.118Z INFO  [shop] req=req-1 POST /orders | START',
        '(1 line, 0 malformed lines skipped)',
      ].join('\n'),
    );
  });

  it('names the error of an unreadable file', async () => {
    const missing = join(dir, 'missing.log');

    await expect(
      findRequest([missing], { reqId: 'b81e44' }),
    ).rejects.toMatchObject({ name: 'LogFileError' });
  });

  it('reads CRLF line endings', async () => {
    const file = join(dir, 'crlf.log');
    await appendFile(
      file,
      ORDER_LINES.map((line) => `${JSON.stringify(line)}\r\n`).join(''),
    );

    const text = await findRequest([file], { reqId: '7f3a9c' });

    expect(text.split('\n').at(-1)).toBe(
      '(2 lines, 0 malformed lines skipped)',
    );
  });

  it('keeps only the lines of the given service', async () => {
    const worker = { ...ORDER_LINES[1], service: 'worker' };
    const file = await writeLogFile(dir, 'app.log', [...ORDER_LINES, worker]);

    const text = await findRequest([file], {
      reqId: 'b81e44',
      service: 'worker',
    });

    expect(text).toBe(
      [
        '2026-10-24T14:15:04.300Z INFO  [worker] req=b81e44 POST /orders | START',
        '(1 line, 0 malformed lines skipped)',
      ].join('\n'),
    );
  });

  it('reads the files in the order given', async () => {
    const first = await writeLogFile(dir, 'b.log', ORDER_LINES.slice(4, 5));
    const second = await writeLogFile(dir, 'a.log', ORDER_LINES.slice(1, 2));

    const text = await findRequest([first, second], { reqId: 'b81e44' });

    expect(text.split('\n')).toEqual([
      '2026-10-24T14:15:04.305Z WARN  [shop] req=b81e44 POST /orders | FAILED 500 5ms',
      '2026-10-24T14:15:04.300Z INFO  [shop] req=b81e44 POST /orders | START',
      '(2 lines, 0 malformed lines skipped)',
    ]);
  });

  it('says so when no line has the reqId', async () => {
    const file = await writeLogFile(dir, 'app.log', ORDER_LINES);

    await expect(findRequest([file], { reqId: 'zzz' })).resolves.toBe(
      'No line has reqId zzz. (0 lines, 0 malformed lines skipped)',
    );
    await expect(
      findRequest([file], { reqId: 'b81e44', service: 'worker' }),
    ).resolves.toBe(
      'No line has reqId b81e44 in service worker. (0 lines, 0 malformed lines skipped)',
    );
  });

  it('reads the file again on every call', async () => {
    const file = await writeLogFile(dir, 'app.log', ORDER_LINES.slice(0, 2));
    await findRequest([file], { reqId: 'b81e44' });

    await appendFile(file, `${JSON.stringify(ORDER_LINES[4])}\n`);
    const text = await findRequest([file], { reqId: 'b81e44' });

    expect(text.split('\n').at(-1)).toBe(
      '(2 lines, 0 malformed lines skipped)',
    );
  });

  it('rejects with a LogFileError that names a missing file', async () => {
    const missing = join(dir, 'missing.log');

    const result = findRequest([missing], { reqId: 'b81e44' });

    await expect(result).rejects.toBeInstanceOf(LogFileError);
    await expect(result).rejects.toThrow(`Log file not found: ${missing}.`);
  });

  it('rejects with a LogFileError for a directory', async () => {
    const result = findRequest([dir], { reqId: 'b81e44' });

    await expect(result).rejects.toBeInstanceOf(LogFileError);
    await expect(result).rejects.toThrow(`Cannot read log file ${dir}: `);
  });
});
