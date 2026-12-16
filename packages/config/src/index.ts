import { z } from "zod";
import { isIP } from "node:net";

const localOrigin = z
  .url({ protocol: /^https?$/ })
  .refine(
    (value) => new URL(value).origin === value,
    "Use an origin without a trailing slash, path, or credentials",
  );
const environmentSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    API_HOST: z.string().min(1).default("127.0.0.1"),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),
    S3_HEALTH_URL: z.url({ protocol: /^https?$/ }),
    S3_ENDPOINT: localOrigin.optional(),
    S3_ACCESS_KEY: z.string().min(3).optional(),
    S3_SECRET_KEY: z.string().min(8).optional(),
    S3_DOCUMENT_BUCKET: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/)
      .optional(),
    S3_REGION: z.string().min(1).default("us-east-1"),
    CORS_ORIGINS: z
      .string()
      .default("")
      .transform((value) =>
        value
          .split(",")
          .map((origin) => origin.trim())
          .filter(Boolean),
      )
      .pipe(z.array(localOrigin)),
    PROVIDER_ENVIRONMENT: z.enum(["MOCK", "SANDBOX", "LIVE"]),
    INSURANCE_SIMULATOR_ORIGIN: z.literal("http://127.0.0.1:4010").optional(),
    INSURANCE_SIMULATOR_DATA: z.string().min(1).optional(),
    MARKETPLACE_ORGANIZATION_CODE: z
      .string()
      .regex(/^h3-[a-f0-9]{8}$/)
      .optional(),
    MARKETPLACE_INSURER_IDENTIFIERS: z
      .string()
      .default("")
      .transform((value) =>
        value
          .split(",")
          .map((name) => name.trim())
          .filter(Boolean),
      )
      .pipe(z.array(z.string().max(64)).max(30)),
    CUSTOMER_BROWSER_ORIGIN: localOrigin.optional(),
    CUSTOMER_DRAFT_FORM_KEY: z
      .string()
      .regex(/^[a-z][a-z0-9_]{0,39}$/)
      .optional(),
    SESSION_TTL_MINUTES: z.coerce.number().int().min(5).max(120).default(60),
    SESSION_IDLE_MINUTES: z.coerce.number().int().min(5).max(30).default(15),
    MFA_FRESH_MINUTES: z.coerce.number().int().min(1).max(15).default(10),
    MFA_ENCRYPTION_KEY: z
      .string()
      .regex(/^[a-f0-9]{64}$/i)
      .optional(),
    ADMIN_BROWSER_ORIGIN: localOrigin.default("http://127.0.0.1:3003"),
    CRM_BROWSER_ORIGIN: localOrigin.default("http://127.0.0.1:3002"),
    API_TRUSTED_PROXIES: z
      .string()
      .default("")
      .transform((value) =>
        value
          .split(",")
          .map((address) => address.trim())
          .filter(Boolean),
      )
      .pipe(z.array(z.string().refine((address) => isIP(address) !== 0))),
    API_PROXY_SHARED_SECRET: z.preprocess(
      (value) => (value === "" ? undefined : value),
      z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
    ),
  })
  .superRefine((env, context) => {
    if (
      (env.INSURANCE_SIMULATOR_ORIGIN || env.INSURANCE_SIMULATOR_DATA) &&
      (env.PROVIDER_ENVIRONMENT !== "MOCK" ||
        env.NODE_ENV === "production" ||
        !env.INSURANCE_SIMULATOR_ORIGIN ||
        !env.INSURANCE_SIMULATOR_DATA)
    )
      context.addIssue({
        code: "custom",
        path: ["INSURANCE_SIMULATOR_ORIGIN"],
        message: "Simulator requires local MOCK mode and a dataset directory",
      });
    if (
      env.CUSTOMER_BROWSER_ORIGIN &&
      (env.NODE_ENV === "production" ||
        env.CUSTOMER_BROWSER_ORIGIN === env.ADMIN_BROWSER_ORIGIN ||
        env.CUSTOMER_BROWSER_ORIGIN === env.CRM_BROWSER_ORIGIN ||
        !["127.0.0.1", "localhost", "[::1]"].includes(
          new URL(env.CUSTOMER_BROWSER_ORIGIN).hostname,
        ))
    )
      context.addIssue({
        code: "custom",
        path: ["CUSTOMER_BROWSER_ORIGIN"],
        message: "Customer preview requires a dedicated local origin",
      });
    if (
      env.CRM_BROWSER_ORIGIN === env.ADMIN_BROWSER_ORIGIN ||
      (env.CRM_BROWSER_ORIGIN.startsWith("http://") &&
        !["127.0.0.1", "localhost", "[::1]"].includes(
          new URL(env.CRM_BROWSER_ORIGIN).hostname,
        ))
    )
      context.addIssue({
        code: "custom",
        path: ["CRM_BROWSER_ORIGIN"],
        message: "CRM requires a separate origin and HTTP requires loopback",
      });
    if (env.API_TRUSTED_PROXIES.length && !env.API_PROXY_SHARED_SECRET)
      context.addIssue({
        code: "custom",
        path: ["API_PROXY_SHARED_SECRET"],
        message: "Required when API proxies are configured",
      });
    if (
      (env.NODE_ENV === "production") !==
      (env.PROVIDER_ENVIRONMENT === "LIVE")
    ) {
      context.addIssue({
        code: "custom",
        path: ["PROVIDER_ENVIRONMENT"],
        message: "LIVE is restricted to production, which requires LIVE",
      });
    }
    if (env.NODE_ENV === "production") {
      for (const field of [
        ...(!env.MFA_ENCRYPTION_KEY ? ["MFA_ENCRYPTION_KEY"] : []),
        ...(!env.ADMIN_BROWSER_ORIGIN.startsWith("https://")
          ? ["ADMIN_BROWSER_ORIGIN"]
          : []),
      ]) {
        context.addIssue({
          code: "custom",
          path: [field],
          message: "Required in production",
        });
      }
    } else if (
      env.ADMIN_BROWSER_ORIGIN.startsWith("http://") &&
      !["127.0.0.1", "localhost", "[::1]"].includes(
        new URL(env.ADMIN_BROWSER_ORIGIN).hostname,
      )
    ) {
      context.addIssue({
        code: "custom",
        path: ["ADMIN_BROWSER_ORIGIN"],
        message: "HTTP requires loopback",
      });
    }
  });

export type Environment = z.output<typeof environmentSchema>;

export function readEnvironment(
  input: NodeJS.ProcessEnv = process.env,
): Environment {
  const result = environmentSchema.safeParse(input);
  if (!result.success) {
    const fields = [
      ...new Set(result.error.issues.map((issue) => issue.path.join("."))),
    ];
    throw new Error(
      `Invalid environment configuration for ${fields.join(", ")}`,
    );
  }
  return result.data;
}
