import { describe, it, expect } from "vitest";
import { parseSettingsMap, DEFAULT_SITE_SETTINGS } from "@/hooks/use-site-settings";

describe("Merchant ID in site settings", () => {
  it("defaults store.merchant_id to 36746 when unset", () => {
    expect(DEFAULT_SITE_SETTINGS["store.merchant_id"]).toBe("36746");
    const parsed = parseSettingsMap({});
    expect(parsed.merchantId).toBe("36746");
  });

  it("uses custom trimmed merchant ID when configured", () => {
    const parsed = parseSettingsMap({ "store.merchant_id": " 98765 " });
    expect(parsed.merchantId).toBe("98765");
  });

  it("returns empty string when explicitly cleared in DB so invoice hides it", () => {
    const parsed = parseSettingsMap({ "store.merchant_id": "" });
    expect(parsed.merchantId).toBe("");

    const parsedWhitespace = parseSettingsMap({ "store.merchant_id": "   " });
    expect(parsedWhitespace.merchantId).toBe("");
  });
});
