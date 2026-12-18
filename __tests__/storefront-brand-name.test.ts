import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_STORE_NAME_BN } from "@/lib/storefront-i18n";

const { mockGetSupabaseAdmin, mockState } = vi.hoisted(() => {
  const mockState = {
    siteSettingsRows: [] as Array<{ key: string; value: unknown }>,
  };

  const createQueryBuilder = (table: string) => {
    const builder: any = {
      select: () => builder,
      eq: () => builder,
      in: () => builder,
      order: () => builder,
      then: (resolve: (val: any) => void) => {
        if (table === "site_settings") {
          resolve({ data: mockState.siteSettingsRows, error: null });
          return;
        }
        resolve({ data: [], error: null });
      },
    };
    return builder;
  };

  const mockGetSupabaseAdmin = vi.fn(() => ({
    from: (table: string) => createQueryBuilder(table),
  }));

  return { mockGetSupabaseAdmin, mockState };
});

vi.mock("next/cache", () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: () => mockGetSupabaseAdmin(),
}));

vi.mock("@/lib/delivery-charge", () => ({
  DEFAULT_DELIVERY_CONFIG: {
    insideDhakaFee: 70,
    outsideDhakaFee: 130,
    freeDeliveryEnabled: false,
    freeDeliveryThreshold: 0,
  },
}));

vi.mock("next/image", () => ({
  default: (props: React.ImgHTMLAttributes<HTMLImageElement>) =>
    React.createElement("img", props),
}));

import { getStorefrontProductsAction } from "@/actions/storefront-products";
import { IntroSection } from "@/components/storefront/intro-section";

describe("Storefront Bangla brand name", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.siteSettingsRows = [];
  });

  it("reads store.name_bn from site_settings and falls back to খেজুরের খাঁটি গুড় when unset", async () => {
    mockState.siteSettingsRows = [{ key: "store.name", value: "Gramayon" }];
    const fallbackResult = await getStorefrontProductsAction();
    expect(fallbackResult.storeName).toBe("Gramayon");
    expect(fallbackResult.storeNameBn).toBe(DEFAULT_STORE_NAME_BN);

    mockState.siteSettingsRows = [
      { key: "store.name", value: "Gramayon" },
      { key: "store.name_bn", value: "গ্রামায়ন" },
    ];
    const configuredResult = await getStorefrontProductsAction();
    expect(configuredResult.storeName).toBe("Gramayon");
    expect(configuredResult.storeNameBn).toBe("গ্রামায়ন");
  });

  it("always renders the Bangla brand name in IntroSection regardless of language", () => {
    const bnHtml = renderToStaticMarkup(
      React.createElement(IntroSection, {
        lang: "bn",
        storeName: "Gramayon",
        storeNameBn: DEFAULT_STORE_NAME_BN,
      })
    );
    const enHtml = renderToStaticMarkup(
      React.createElement(IntroSection, {
        lang: "en",
        storeName: "Gramayon",
        storeNameBn: DEFAULT_STORE_NAME_BN,
      })
    );

    expect(bnHtml).toContain(`>${DEFAULT_STORE_NAME_BN}</h1>`);
    expect(bnHtml).toContain("font-bangla");
    expect(enHtml).toContain(`>${DEFAULT_STORE_NAME_BN}</h1>`);
    expect(enHtml).not.toContain(">Gramayon</h1>");
  });
});
