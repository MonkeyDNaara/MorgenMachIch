import { describe, expect, it } from "vitest";
import { ApiRequestError } from "@/lib/api/client";
import {
  describeAccountWriteError,
  formatMegabytes,
} from "@/features/settings/lib/accountWriteError";

const FALLBACK = "Import failed.";

describe("describeAccountWriteError (#553)", () => {
  it("lists the problems of a refused file (422 with issues)", () => {
    const error = new ApiRequestError(422, "validation", "Invalid backup", [
      "Task 3 has no title.",
    ]);
    expect(describeAccountWriteError(error, FALLBACK)).toEqual({
      message: "The server refused this file:",
      details: ["Task 3 has no title."],
    });
  });

  it("keeps the message of a 422 without issues", () => {
    const error = new ApiRequestError(422, "validation", "Set a time zone first.");
    expect(describeAccountWriteError(error, FALLBACK)).toEqual({
      message: "Set a time zone first.",
      details: [],
    });
  });

  it.each([
    [413, "payload_too_large", "The request body is larger than 5 MB."],
    [429, "rate_limited", "Too many imports or deletes. Try again in a few minutes."],
    [0, "network", "No connection. Check the network and try again."],
    [401, "unauthorized", "Sign in again."],
    [403, "forbidden", "This needs a signed-in session."],
  ])("keeps the API's message for %i", (status, code, message) => {
    expect(describeAccountWriteError(new ApiRequestError(status, code, message), FALLBACK)).toEqual(
      { message, details: [] },
    );
  });

  it("falls back for a server error or anything else", () => {
    const error = new ApiRequestError(500, "internal", "Something went wrong.");
    expect(describeAccountWriteError(error, FALLBACK).message).toBe(FALLBACK);
    expect(describeAccountWriteError(new Error("x"), FALLBACK).message).toBe(FALLBACK);
  });
});

describe("formatMegabytes", () => {
  it("rounds to one decimal and drops a trailing .0", () => {
    expect(formatMegabytes(5 * 1024 * 1024)).toBe("5 MB");
    expect(formatMegabytes(6.25 * 1024 * 1024)).toBe("6.3 MB");
  });
});
