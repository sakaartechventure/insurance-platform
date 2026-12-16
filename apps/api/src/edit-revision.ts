import { ConflictException } from "@nestjs/common";

export function requireRevision(expected: number | undefined, current: number) {
  // A first configuration write has no previous revision.
  if ((expected ?? (current === 0 ? 0 : undefined)) !== current)
    throw new ConflictException(
      "This record changed or the edit revision is missing. Reload the page before saving.",
    );
}
