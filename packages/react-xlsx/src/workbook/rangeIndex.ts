import { contains, intersects, type Range } from './address';

/** Rows that share a bucket. */
const BUCKET = 64;
const bucketOf = (row: number) => Math.floor(row / BUCKET);

/** Finds what covers a cell or crosses a range without walking through everything on the sheet. */
export class RangeIndex<T> {
  private readonly items = new Set<T>();
  private readonly buckets = new Map<number, T[]>();
  /** Items too tall to list in every bucket they cross. */
  private readonly tall = new Set<T>();

  constructor(private readonly rangeOf: (item: T) => Range, items: Iterable<T> = []) {
    for (const item of items) this.add(item);
  }

  [Symbol.iterator](): Iterator<T> {
    return this.items[Symbol.iterator]();
  }

  add(item: T): void {
    this.items.add(item);
    const [first, last] = this.bucketsOf(this.rangeOf(item));
    if (last - first > 16) { this.tall.add(item); return; }
    for (let n = first; n <= last; n++) {
      const bucket = this.buckets.get(n);
      if (bucket) bucket.push(item);
      else this.buckets.set(n, [item]);
    }
  }
  remove(item: T): void {
    if (!this.items.delete(item) || this.tall.delete(item)) return;
    const [first, last] = this.bucketsOf(this.rangeOf(item));
    for (let n = first; n <= last; n++) {
      const bucket = this.buckets.get(n);
      bucket?.splice(bucket.indexOf(item), 1);
    }
  }
  private bucketsOf({ top, bottom }: Range): [number, number] {
    return [bucketOf(top), bucketOf(bottom)];
  }

  /** What covers a cell. */
  at(row: number, col: number): T | undefined {
    for (const item of this.buckets.get(bucketOf(row)) ?? []) if (contains(this.rangeOf(item), row, col)) return item;
    for (const item of this.tall) if (contains(this.rangeOf(item), row, col)) return item;
    return undefined;
  }
  /** Everything that shares a cell with a range. */
  *crossing(range: Range): Generator<T, void, undefined> {
    const [first, last] = this.bucketsOf(range);
    if (last - first > 16) {
      for (const item of this.items) if (intersects(this.rangeOf(item), range)) yield item;
      return;
    }
    for (let n = first; n <= last; n++) {
      for (const item of this.buckets.get(n) ?? []) {
        const own = this.rangeOf(item);
        // One that starts further up has come by already.
        if (Math.max(bucketOf(own.top), first) === n && intersects(own, range)) yield item;
      }
    }
    for (const item of this.tall) if (intersects(this.rangeOf(item), range)) yield item;
  }
}
