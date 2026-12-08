import { describe, expect, it } from "vitest";
import {
  CART_DOCK_LOOP_INTERVAL_MS,
  formatMobileDockPrice,
  getNextCartDockPhase,
  resolveCartDockDisplay,
} from "@/components/storefront/mobile-dock";

describe("MobileDock cart label loop logic", () => {
  it("uses a 2.2s interval for alternating price and confirm-order text", () => {
    expect(CART_DOCK_LOOP_INTERVAL_MS).toBe(2200);
  });

  it("keeps showing Cart when the cart is empty regardless of phase", () => {
    expect(
      resolveCartDockDisplay({
        quantity: 0,
        subtotal: 0,
        lang: "bn",
        phase: "cta",
        shouldReduceMotion: false,
      })
    ).toEqual({ mode: "empty", text: "কার্ট" });

    expect(
      resolveCartDockDisplay({
        quantity: 0,
        subtotal: 700,
        lang: "en",
        phase: "price",
        shouldReduceMotion: false,
      })
    ).toEqual({ mode: "empty", text: "Cart" });
  });

  it("shows confirm order CTA and cart subtotal one by one when items are in cart", () => {
    expect(
      resolveCartDockDisplay({
        quantity: 1,
        subtotal: 700,
        lang: "bn",
        phase: "cta",
        shouldReduceMotion: false,
      })
    ).toEqual({ mode: "cta", text: "অর্ডার নিশ্চিত করুন" });

    expect(
      resolveCartDockDisplay({
        quantity: 1,
        subtotal: 700,
        lang: "bn",
        phase: "price",
        shouldReduceMotion: false,
      })
    ).toEqual({ mode: "price", text: "৳৭০০" });

    expect(
      resolveCartDockDisplay({
        quantity: 2,
        subtotal: 1400,
        lang: "en",
        phase: "cta",
        shouldReduceMotion: false,
      })
    ).toEqual({ mode: "cta", text: "Confirm Order" });

    expect(
      resolveCartDockDisplay({
        quantity: 2,
        subtotal: 1400,
        lang: "en",
        phase: "price",
        shouldReduceMotion: false,
      })
    ).toEqual({ mode: "price", text: "৳1,400" });
  });

  it("toggles cleanly between cta and price phases", () => {
    expect(getNextCartDockPhase("cta")).toBe("price");
    expect(getNextCartDockPhase("price")).toBe("cta");
  });

  it("stays on static Confirm Order CTA when prefers-reduced-motion is enabled", () => {
    expect(
      resolveCartDockDisplay({
        quantity: 2,
        subtotal: 1400,
        lang: "bn",
        phase: "price",
        shouldReduceMotion: true,
      })
    ).toEqual({ mode: "cta", text: "অর্ডার নিশ্চিত করুন" });

    expect(
      resolveCartDockDisplay({
        quantity: 2,
        subtotal: 1400,
        lang: "en",
        phase: "price",
        shouldReduceMotion: true,
      })
    ).toEqual({ mode: "cta", text: "Confirm Order" });
  });

  it("formats mobile dock prices cleanly in Bengali and English", () => {
    expect(formatMobileDockPrice(700, "bn")).toBe("৳৭০০");
    expect(formatMobileDockPrice(1400, "bn")).toBe("৳১,৪০০");
    expect(formatMobileDockPrice(700, "en")).toBe("৳700");
    expect(formatMobileDockPrice(1399.6, "en")).toBe("৳1,400");
    expect(formatMobileDockPrice(-50, "en")).toBe("৳0");
    expect(formatMobileDockPrice(Number.NaN, "bn")).toBe("৳০");
  });
});
