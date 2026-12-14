import { describe, expect, it } from "vitest";
import {
  CART_DOCK_LOOP_INTERVAL_MS,
  buildMobileDockContactChannels,
  formatMobileDockPrice,
  getNextCartDockPhase,
  getRadialArcOffsets,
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

describe("MobileDock radial contact arc helpers", () => {
  it("builds a 5-channel peak-centered arc when Messenger and IMO are configured", () => {
    const channels = buildMobileDockContactChannels({
      lang: "bn",
      hotline: "01843557389",
      messengerUrl: "https://m.me/1469306489588846",
      imoUrl: "https://s.imoim.net/H1lfS1",
      refCode: "W1234",
    });

    expect(channels.map((c) => c.id)).toEqual([
      "imo",
      "whatsapp",
      "phone",
      "messenger",
      "sms",
    ]);
    expect(channels.map((c) => c.label)).toEqual([
      "ইমো",
      "হোয়াটসঅ্যাপ",
      "কল করুন",
      "মেসেঞ্জার",
      "এসএমএস",
    ]);
    expect(channels.every((c) => c.tooltip.trim().length > 0)).toBe(true);
    expect(channels[2].tooltip).toContain("01843557389");
    expect(channels[2].href).toBe("tel:01843557389");
    expect(channels[1].href).toContain("https://wa.me/8801843557389?text=");
    expect(channels[1].href).toContain("W1234");
    expect(channels[3].href).toContain("https://m.me/1469306489588846");
    expect(channels[3].href).toContain("W1234");
    expect(channels[4].href).toContain("sms:01843557389?body=");
  });

  it("omits Messenger or IMO cleanly when explicitly disabled with empty strings", () => {
    const onlyCore = buildMobileDockContactChannels({
      lang: "en",
      hotline: "01843557389",
      messengerUrl: "",
      imoUrl: "",
    });
    expect(onlyCore.map((c) => c.id)).toEqual(["whatsapp", "phone", "sms"]);
    expect(onlyCore.map((c) => c.label)).toEqual([
      "WhatsApp",
      "Direct Call",
      "SMS",
    ]);

    const withMessengerOnly = buildMobileDockContactChannels({
      lang: "en",
      hotline: "01843557389",
      messengerUrl: "https://m.me/1469306489588846",
      imoUrl: "",
    });
    expect(withMessengerOnly.map((c) => c.id)).toEqual([
      "whatsapp",
      "phone",
      "messenger",
      "sms",
    ]);
  });

  it("returns symmetric radial arc coordinates with center peak higher than flanks", () => {
    const five = getRadialArcOffsets(5);
    expect(five).toHaveLength(5);
    expect(five[2].x).toBe(0);
    expect(five[0].x).toBe(-five[4].x);
    expect(five[1].x).toBe(-five[3].x);
    expect(five[0].y).toBe(five[4].y);
    expect(five[1].y).toBe(five[3].y);
    expect(five[2].y).toBeLessThan(five[1].y);
    expect(five[1].y).toBeLessThan(five[0].y);

    const three = getRadialArcOffsets(3);
    expect(three).toHaveLength(3);
    expect(three[1].x).toBe(0);
    expect(three[0].x).toBe(-three[2].x);
    expect(three[1].y).toBeLessThan(three[0].y);
  });

  it("ensures radial icon circles and badge labels never overlap each other for 3, 4, or 5 items", () => {
    const circleSize = 48;
    const badgeGap = 10;
    const badgeHeight = 22;
    const badgeMaxWidth = 88; // wide Bengali pill like "হোয়াটসঅ্যাপ"

    for (const count of [3, 4, 5]) {
      const points = getRadialArcOffsets(count);
      const boxes = points.map((p) => {
        const bottom = Math.abs(p.y) + 14;
        const badgeTop = bottom + badgeHeight;
        const circleBottom = badgeTop + badgeGap;
        const circleTop = circleBottom + circleSize;
        return {
          circle: {
            left: p.x - circleSize / 2,
            right: p.x + circleSize / 2,
            bottom: circleBottom,
            top: circleTop,
          },
          badge: {
            left: p.x - badgeMaxWidth / 2,
            right: p.x + badgeMaxWidth / 2,
            bottom,
            top: badgeTop,
          },
        };
      });

      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i];
          const b = boxes[j];
          const overlaps = (
            r1: { left: number; right: number; bottom: number; top: number },
            r2: { left: number; right: number; bottom: number; top: number }
          ) =>
            r1.left < r2.right &&
            r1.right > r2.left &&
            r1.bottom < r2.top &&
            r1.top > r2.bottom;

          expect(overlaps(a.circle, b.circle)).toBe(false);
          expect(overlaps(a.badge, b.circle)).toBe(false);
          expect(overlaps(a.circle, b.badge)).toBe(false);
          expect(overlaps(a.badge, b.badge)).toBe(false);
        }
      }
    }
  });
});
