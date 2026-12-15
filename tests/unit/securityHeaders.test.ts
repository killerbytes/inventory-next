import { describe, expect, it } from "vitest";
import nextConfig, { securityHeaders } from "../../next.config.mjs";

const header = (key: string) =>
  securityHeaders.find((h: { key: string }) => h.key === key)?.value as string;

describe("security headers", () => {
  it("applies the headers to every route", async () => {
    const rules = await nextConfig.headers!();
    expect(rules).toContainEqual({ source: "/:path*", headers: securityHeaders });
  });

  it("blocks framing so pages cannot be clickjacked", () => {
    expect(header("X-Frame-Options")).toBe("DENY");
    expect(header("Content-Security-Policy")).toContain("frame-ancestors 'none'");
  });

  it("keeps scripts, plugins, base URLs and form posts on this origin", () => {
    const csp = header("Content-Security-Policy");
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
  });

  it("allows Google Fonts used by globals.css and the Sentry replay worker", () => {
    const csp = header("Content-Security-Policy");
    expect(csp).toContain("https://fonts.googleapis.com");
    expect(csp).toContain("https://fonts.gstatic.com");
    expect(csp).toContain("worker-src 'self' blob:");
  });

  it("stops MIME sniffing and leaking full URLs to other sites", () => {
    expect(header("X-Content-Type-Options")).toBe("nosniff");
    expect(header("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
  });
});
