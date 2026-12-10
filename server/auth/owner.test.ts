import { describe, expect, it } from "vitest";
import { ApiError } from "@/server/api/errors";
import {
  isOwnerFrom,
  isOwnerId,
  requireOwner,
  UNKNOWN_ENDPOINT_MESSAGE,
} from "@/server/auth/owner";

const OWNER = "0b7d4c2e-5f1a-4c3b-9d8e-7a6f5e4d3c2b";
const OTHER = "1b7d4c2e-5f1a-4c3b-9d8e-7a6f5e4d3c2b";

describe("owner gate (#508)", () => {
  it("isOwnerId is true only for the configured owner", () => {
    expect(isOwnerId(OWNER, OWNER)).toBe(true);
    expect(isOwnerId(OWNER, OTHER)).toBe(false);
    expect(isOwnerId(OWNER, null)).toBe(false);
    expect(isOwnerId(null, OWNER)).toBe(false);
  });

  it("requireOwner lets the owner through and gives everyone else the unknown-endpoint 404", () => {
    expect(() => requireOwner(OWNER, OWNER)).not.toThrow();
    for (const [ownerId, userId] of [
      [OWNER, OTHER],
      [null, OWNER],
    ] as const) {
      try {
        requireOwner(ownerId, userId);
        expect.unreachable();
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        expect(error).toMatchObject({
          status: 404,
          code: "not_found",
          message: UNKNOWN_ENDPOINT_MESSAGE,
        });
      }
    }
  });

  it("isOwnerFrom never throws and skips the session lookup without an owner", async () => {
    let reads = 0;
    const read = async () => {
      reads += 1;
      return OWNER;
    };
    expect(await isOwnerFrom(OWNER, read)).toBe(true);
    expect(await isOwnerFrom(null, read)).toBe(false);
    expect(reads).toBe(1);
    expect(
      await isOwnerFrom(OWNER, async () => {
        throw new Error("auth down");
      }),
    ).toBe(false);
  });
});
