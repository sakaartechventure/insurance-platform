import { createHash } from "node:crypto";
import {
  HttpException,
  Inject,
  Injectable,
  ServiceUnavailableException,
  type OnModuleDestroy,
} from "@nestjs/common";
import type { Environment } from "@insurance/config";
import Redis from "ioredis";
import { ENVIRONMENT } from "../infrastructure";

const rules = {
  login: { network: 10, account: 10 },
  customerLogin: { network: 10, account: 8 },
  challenge: { network: 60, account: 12 },
  verification: { network: 40, account: 8 },
  recovery: { network: 20, account: 5 },
} as const;

const countAttempts = `
local allowed = 1
for i, key in ipairs(KEYS) do
  local count = redis.call('INCR', key)
  if count == 1 then redis.call('EXPIRE', key, 60) end
  if count > tonumber(ARGV[i]) then allowed = 0 end
end
return allowed
`;

@Injectable()
export class AuthenticationAbuseControl implements OnModuleDestroy {
  private readonly redis: Redis;

  constructor(@Inject(ENVIRONMENT) env: Environment) {
    this.redis = new Redis(env.REDIS_URL, {
      lazyConnect: true,
      connectTimeout: 1500,
      commandTimeout: 1500,
      maxRetriesPerRequest: 0,
    });
    this.redis.on("error", () => undefined);
  }

  async check(kind: keyof typeof rules, ip: string, account: string) {
    // Redis keys contain neither email addresses nor raw network identifiers.
    const key = (type: string, value: string) =>
      `insurance:auth:${kind}:${type}:${createHash("sha256").update(value).digest("hex")}`;
    let allowed: unknown;
    try {
      allowed = await this.redis.eval(
        countAttempts,
        2,
        key("network", ip),
        key("account", account),
        rules[kind].network,
        rules[kind].account,
      );
    } catch {
      throw new ServiceUnavailableException(
        "Authentication is temporarily unavailable",
      );
    }
    if (allowed !== 1)
      throw new HttpException("Too many attempts. Try again in a minute.", 429);
  }

  onModuleDestroy() {
    this.redis.disconnect();
  }
}
