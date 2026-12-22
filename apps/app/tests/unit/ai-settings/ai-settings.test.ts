import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "~/server/aiSettings/crypto";
import { resolveAiSummaryConfig } from "~/server/aiSettings/resolve";
import { normalizeSummaryBaseUrl } from "~/server/aiSettings/service";

describe("AI summary settings crypto", () => {
  it("round-trips an API key and hides the plaintext", () => {
    const encrypted = encryptSecret("sk-test-secret-key-1234");
    expect(encrypted).not.toContain("sk-test-secret-key");
    expect(decryptSecret(encrypted)).toBe("sk-test-secret-key-1234");
  });

  it("uses a fresh IV for every encryption", () => {
    expect(encryptSecret("same")).not.toBe(encryptSecret("same"));
  });

  it("returns null for missing or malformed ciphertext", () => {
    expect(decryptSecret(null)).toBeNull();
    expect(decryptSecret("not-a-valid-payload")).toBeNull();
    expect(decryptSecret("a.b.c")).toBeNull();
  });
});

describe("resolveAiSummaryConfig", () => {
  const envConfig = {
    baseUrl: "https://env.example/v1",
    model: "env-model",
    apiKey: "env-key",
  };

  it("prefers user settings over the environment default", () => {
    const resolved = resolveAiSummaryConfig({
      user: {
        baseUrl: "https://user.example/v1/",
        model: "user-model",
        apiKey: "user-key",
      },
      env: envConfig,
    });
    expect(resolved.source).toBe("user");
    expect(resolved.config).toEqual({
      baseUrl: "https://user.example/v1",
      model: "user-model",
      apiKey: "user-key",
    });
  });

  it("allows a user config without an API key for local endpoints", () => {
    const resolved = resolveAiSummaryConfig({
      user: {
        baseUrl: "http://localhost:11434/v1",
        model: "qwen2.5",
        apiKey: null,
      },
      env: envConfig,
    });
    expect(resolved.source).toBe("user");
    expect(resolved.config?.apiKey).toBeUndefined();
  });

  it("falls back to the environment config and then none", () => {
    expect(resolveAiSummaryConfig({ user: null, env: envConfig }).source).toBe(
      "env",
    );
    expect(resolveAiSummaryConfig({ user: null, env: null })).toEqual({
      source: "none",
      config: null,
    });
  });
});

describe("normalizeSummaryBaseUrl", () => {
  it("trims whitespace and trailing slashes", () => {
    expect(normalizeSummaryBaseUrl(" https://api.example.com/v1/// ")).toBe(
      "https://api.example.com/v1",
    );
  });

  it("rejects invalid URLs and non-http protocols", () => {
    expect(() => normalizeSummaryBaseUrl("not a url")).toThrow();
    expect(() => normalizeSummaryBaseUrl("ftp://example.com/v1")).toThrow();
  });
});
