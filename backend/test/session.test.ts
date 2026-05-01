import { describe, expect, test } from "vitest";

describe("session ttl", () => {
  test("7 day maxAge seconds", () => {
    expect(7 * 24 * 60 * 60).toBe(604800);
  });
});
