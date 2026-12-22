import { afterEach, describe, expect, it } from "vitest";
import Redis from "ioredis";

import { redis, setRedisClient } from "../../src/config/redis";

function offlineClient(db: number): Redis {
  return new Redis({ lazyConnect: true, db });
}

describe("shared redis client", () => {
  const clients: Redis[] = [];

  afterEach(() => {
    for (const client of clients.splice(0)) client.disconnect();
  });

  function use(db: number): Redis {
    const client = offlineClient(db);
    clients.push(client);
    setRedisClient(client);
    return client;
  }

  it("given a method read before the client is replaced, when it is called, then it acts on the new client", () => {
    use(1);
    const defineCommand = redis.defineCommand;
    const second = use(2);

    defineCommand("probe", { numberOfKeys: 0, lua: "return 1" });

    expect(Object.hasOwn(second, "probe")).toBe(true);
  });

  it("given a command defined on the first client, when the client is replaced, then the command is not reported any more", () => {
    use(1);
    redis.defineCommand("probe", { numberOfKeys: 0, lua: "return 1" });
    expect(Object.hasOwn(redis, "probe")).toBe(true);

    use(2);

    expect(Object.hasOwn(redis, "probe")).toBe(false);
    expect(Reflect.get(redis, "probe")).toBeUndefined();
  });
});
