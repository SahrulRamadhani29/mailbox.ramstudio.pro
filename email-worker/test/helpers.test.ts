import { describe, expect, test } from "vitest";
import { normalizeRecipient, snippet } from "../src/index";

describe("email helpers", () => {
  test("normalizes bracketed recipient", () => {
    expect(normalizeRecipient("User <USER001@ramstudio.pro>")).toBe("user001@ramstudio.pro");
  });

  test("snippet trims and caps", () => {
    expect(snippet(" hello\nworld ")).toBe("hello world");
  });
});
