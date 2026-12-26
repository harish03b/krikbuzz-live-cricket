import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { moderateChatMessage } from "../moderation.js";

describe("moderateChatMessage (local filter)", () => {
  const originalKey = process.env.GEMINI_API_KEY;

  beforeEach(() => {
    // Keep unit tests offline and deterministic
    delete process.env.GEMINI_API_KEY;
  });

  afterEach(() => {
    if (originalKey) process.env.GEMINI_API_KEY = originalKey;
  });

  it("allows normal cricket banter and cheering", async () => {
    const res1 = await moderateChatMessage("What a massive six by Kohli!");
    const res2 = await moderateChatMessage("Terrible bowling change by the captain");
    expect(res1.allowed).toBe(true);
    expect(res2.allowed).toBe(true);
  });

  it("blocks explicit profanity and misspelled variants", async () => {
    const cases = [
      "you fuckeer",
      "you idiont",
      "you mad donkey lazy fucker",
      "what a bullshit call",
    ];
    for (const msg of cases) {
      const res = await moderateChatMessage(msg);
      expect(res.allowed, `Expected "${msg}" to be blocked`).toBe(false);
    }
  });

  it("blocks abusive Hinglish slurs", async () => {
    const res = await moderateChatMessage("kya chutiya bowling hai");
    expect(res.allowed).toBe(false);
  });
});
