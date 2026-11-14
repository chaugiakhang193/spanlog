/**
 * Inserts item into list. The list stays sorted from the highest rank down and
 * holds at most limit items. An item that ties an earlier one goes after it.
 * Equal ranks keep the order of the scan.
 */
export function insertRanked<T>(
  list: T[],
  item: T,
  limit: number,
  rank: (value: T) => number,
): void {
  const value = rank(item);
  let index = list.length;
  while (index > 0 && rank(list[index - 1] as T) < value) {
    index -= 1;
  }
  if (index >= limit) {
    return;
  }
  list.splice(index, 0, item);
  if (list.length > limit) {
    list.pop();
  }
}
