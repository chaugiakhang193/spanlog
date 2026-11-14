import { describe, expect, it } from 'vitest';
import { insertRanked } from './ranked.js';

interface Entry {
  name: string;
  rank: number;
}

function ranked(entries: readonly Entry[], limit: number): string[] {
  const list: Entry[] = [];
  for (const entry of entries) {
    insertRanked(list, entry, limit, (value) => value.rank);
  }
  return list.map((entry) => entry.name);
}

describe('insertRanked', () => {
  it('keeps the highest ranks, highest first', () => {
    const entries = [
      { name: 'a', rank: 3 },
      { name: 'b', rank: 9 },
      { name: 'c', rank: 1 },
      { name: 'd', rank: 5 },
    ];

    expect(ranked(entries, 3)).toEqual(['b', 'd', 'a']);
  });

  it('keeps the scan order for equal ranks', () => {
    const entries = [
      { name: 'a', rank: 5 },
      { name: 'b', rank: 5 },
      { name: 'c', rank: 5 },
    ];

    expect(ranked(entries, 2)).toEqual(['a', 'b']);
  });
});
