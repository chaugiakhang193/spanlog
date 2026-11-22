import { describe, expect, it } from 'vitest';
import { parseLogLine } from './log-line.js';
import { specLines } from './testing/fixtures.js';

describe('parseLogLine', () => {
  const lines = specLines();

  it('loads the render cases of spec/cases.json', () => {
    expect(lines.length).toBeGreaterThanOrEqual(20);
  });

  for (const line of lines) {
    it(`reads the JSON writer line of "${line.name}"`, () => {
      const parsed = parseLogLine(line.text);
      const original = JSON.parse(line.text) as { msg: string; reqId?: string };

      expect(parsed?.msg).toBe(original.msg);
      expect(parsed?.reqId).toBe(original.reqId);
    });
  }

  it('reads a line whose service is the empty string', () => {
    const parsed = parseLogLine(
      JSON.stringify({
        time: '2026-10-24T14:15:03.118Z',
        level: 'info',
        service: '',
        action: 'run',
        phase: 'START',
        msg: 'run | START',
      }),
    );

    expect(parsed?.service).toBe('');
  });

  it.each([
    ['text that is not JSON', 'GET /health 200'],
    ['a JSON value that is not an object', '[1,2]'],
    [
      'a line without msg',
      '{"time":"2026-10-24T14:15:03.118Z","level":"info","service":"shop","action":"run","phase":"START"}',
    ],
    [
      'a level outside the spec',
      '{"time":"2026-10-24T14:15:03.118Z","level":"fatal","service":"shop","action":"run","phase":"START","msg":"run | START"}',
    ],
    [
      'a time that is not ISO 8601 UTC',
      '{"time":"2026-10-24 21:15:03.118 +07:00","level":"info","service":"shop","action":"run","phase":"START","msg":"run | START"}',
    ],
    [
      'an ms that is not a number',
      '{"time":"2026-10-24T14:15:03.118Z","level":"info","service":"shop","action":"run","phase":"DONE","ms":"3","msg":"run | DONE 3ms"}',
    ],
    [
      'a pino line',
      '{"level":30,"time":1761315303118,"service":"shop","action":"run","phase":"START","msg":"run | START"}',
    ],
  ])('returns undefined for %s', (_name, text) => {
    expect(parseLogLine(text)).toBeUndefined();
  });
});
