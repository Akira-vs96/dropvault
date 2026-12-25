import { describe, expect, it } from "vitest";
import { formatBytes, formatRelativeTime, isSafeHttpUrl, looksLikeUrl } from "@/lib/utils";

describe("utils", () => {
  it("formats bytes accurately", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(null)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1024)).toBe("1.0 KB");
    expect(formatBytes(1024 * 1024 * 2.5)).toBe("2.5 MB");
  });

  it("detects valid http/https URLs with looksLikeUrl", () => {
    expect(looksLikeUrl("https://example.com")).toBe(true);
    expect(looksLikeUrl("http://example.com/path?a=1")).toBe(true);
    expect(looksLikeUrl("javascript:alert(1)")).toBe(false);
    expect(looksLikeUrl("not a url")).toBe(false);
    expect(looksLikeUrl("https://example.com\nextra")).toBe(false);
  });

  it("validates safe http/https URLs", () => {
    expect(isSafeHttpUrl("https://dropvault.app/img.png")).toBe(true);
    expect(isSafeHttpUrl("http://localhost:3000")).toBe(true);
    expect(isSafeHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeHttpUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
    expect(isSafeHttpUrl("")).toBe(false);
    expect(isSafeHttpUrl(undefined)).toBe(false);
  });

  it("formats relative times in Russian", () => {
    const now = Date.now();
    expect(formatRelativeTime(new Date(now - 10_000).toISOString())).toBe("только что");
    // Naive UTC ISO string without trailing 'Z'
    expect(formatRelativeTime(new Date(now - 10_000).toISOString().replace(/Z$/, ""))).toBe("только что");
    expect(formatRelativeTime(new Date(now - 5 * 60_000).toISOString())).toBe("5 мин назад");
    expect(formatRelativeTime(new Date(now - 2 * 60 * 60_000).toISOString())).toBe("2 ч назад");
    expect(formatRelativeTime(new Date(now - 3 * 24 * 60 * 60_000).toISOString())).toBe("3 дн назад");
  });
});
