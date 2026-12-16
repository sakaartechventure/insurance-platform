import { BadRequestException } from "@nestjs/common";

export function parse<T>(
  schema: {
    safeParse(value: unknown):
      | { success: true; data: T }
      | {
          success: false;
          error: {
            issues: readonly {
              message: string;
              path: readonly PropertyKey[];
            }[];
          };
        };
  },
  value: unknown,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success)
    throw new BadRequestException(
      parsed.error.issues.map((issue) =>
        [issue.path.join("."), issue.message].filter(Boolean).join(": "),
      ),
    );
  return parsed.data;
}
