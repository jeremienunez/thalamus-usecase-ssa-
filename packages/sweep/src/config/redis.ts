import Redis from "ioredis";

// Lazy-initialized Redis client. In tests, use ioredis-mock and inject.
// BullMQ requires `maxRetriesPerRequest: null` on blocking-command connections,
// so the default client is created with that option set — callers that inject
// their own client via setRedisClient() must do the same.
let _redis: Redis | null = null;

export function getRedis(): Redis {
  if (!_redis) {
    _redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6380", {
      maxRetriesPerRequest: null,
    });
  }
  return _redis;
}

// Lazy proxy so imports resolve before connection is needed.
//
// BullMQ keeps the methods it reads from a client and tells its own Lua commands
// apart by their being own properties. Both must follow setRedisClient(), or the
// commands are never loaded on the new client.
export const redis: Redis = new Proxy({} as Redis, {
  get(_target, prop) {
    const value: unknown = Reflect.get(getRedis(), prop);
    if (typeof value !== "function") return value;
    return (...args: unknown[]): unknown => {
      const client = getRedis();
      return Reflect.apply(Reflect.get(client, prop), client, args);
    };
  },
  getOwnPropertyDescriptor(_target, prop) {
    const own = Reflect.getOwnPropertyDescriptor(getRedis(), prop);
    return own && { ...own, configurable: true };
  },
});

export function setRedisClient(client: Redis): void {
  _redis = client;
}
