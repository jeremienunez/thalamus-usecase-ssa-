import { describe, expect, it } from "vitest";
import { LruMap } from "./lru-map";

describe("LruMap", () => {
  it("never holds more entries than its capacity", () => {
    const map = new LruMap<number, string>(3);

    for (let i = 0; i < 50; i++) map.set(i, `v${i}`);

    expect(map.size).toBe(3);
    expect([46, 47, 48, 49].map((key) => map.get(key))).toEqual([
      undefined,
      "v47",
      "v48",
      "v49",
    ]);
  });

  it("drops the entry that was used the longest ago, not the oldest write", () => {
    const map = new LruMap<string, number>(2);
    map.set("a", 1);
    map.set("b", 2);
    map.get("a");

    map.set("c", 3);

    expect([map.get("a"), map.get("b"), map.get("c")]).toEqual([1, undefined, 3]);
  });

  it("replaces a value in place without dropping another entry", () => {
    const map = new LruMap<string, number>(2);
    map.set("a", 1);
    map.set("b", 2);

    map.set("a", 10);

    expect(map.size).toBe(2);
    expect([map.get("a"), map.get("b")]).toEqual([10, 2]);
  });

  it("tells a stored null from a missing key", () => {
    const map = new LruMap<string, number | null>(2);
    map.set("unparsable", null);

    expect(map.get("unparsable")).toBeNull();
    expect(map.get("missing")).toBeUndefined();
  });
});
