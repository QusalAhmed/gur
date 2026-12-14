"use client";

import React, { useEffect, useState, useRef, useCallback } from "react";
import Image from "next/image";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  Phone,
  ShoppingBag,
  Home,
  X,
  MessageCircle,
  MessageSquare,
  Copy,
  Check,
} from "lucide-react";
import { toast } from "sonner";
import { StorefrontLang, STOREFRONT_TEXT, toBnNumber } from "@/lib/storefront-i18n";
import { useAppDispatch, useAppSelector } from "@/lib/redux/hooks";
import {
  selectCartTotalQuantity,
  selectCartSubtotal,
  openCart,
} from "@/lib/redux/slices/cart-slice";
import { getOrGenerateInquiryRefCode, trackContact } from "@/lib/facebook-pixel";
import {
  buildInquiryGreetingText,
  buildMessengerChatUrl,
  resolveStorefrontMessengerBaseUrl,
} from "@/lib/messenger";
import { resolveStorefrontImoUrl } from "@/lib/imo";
import { imageKitLoader, isImageKitUrl } from "@/lib/imagekit/loader";

export interface MobileDockProps {
  lang: StorefrontLang;
  onToggleLang?: () => void;
  defaultHotline?: string;
  storeName?: string;
  logoUrl?: string;
  messengerUrl?: string;
  imoUrl?: string;
  activeSection?: "intro" | "products" | "checkout";
  scrollContainerRef?: React.RefObject<HTMLDivElement | null>;
  onIntroClick?: () => void;
  onCheckoutClick?: () => void;
}

export type DockContactChannelId = "phone" | "whatsapp" | "messenger" | "imo" | "sms";

export interface DockContactAction {
  id: DockContactChannelId;
  label: string;
  tooltip: string;
  ariaLabel: string;
  href: string;
  external: boolean;
}

export interface RadialArcPoint {
  x: number;
  y: number;
}

/**
 * Computes symmetric semicircular (x, y) offsets in px relative to the center FAB
 * anchor for 1..5 radial speed-dial actions, keeping >= 70px center-to-center spacing
 * and safe horizontal clearance even on narrow 320px viewports.
 */
export function getRadialArcOffsets(count: number): RadialArcPoint[] {
  if (count <= 0) return [];
  if (count === 1) return [{ x: 0, y: -124 }];
  if (count === 2) {
    return [
      { x: -56, y: -112 },
      { x: 56, y: -112 },
    ];
  }
  if (count === 3) {
    return [
      { x: -86, y: -82 },
      { x: 0, y: -130 },
      { x: 86, y: -82 },
    ];
  }
  if (count === 4) {
    return [
      { x: -108, y: -62 },
      { x: -42, y: -122 },
      { x: 42, y: -122 },
      { x: 108, y: -62 },
    ];
  }
  return [
    { x: -114, y: -56 },
    { x: -66, y: -112 },
    { x: 0, y: -136 },
    { x: 66, y: -112 },
    { x: 114, y: -56 },
  ];
}

/**
 * Builds the symmetric contact action list for the radial arc menu.
 * Peak-centered hierarchy for 5 items: [IMO, WhatsApp, Direct Call, Messenger, SMS].
 * Optional Messenger / IMO channels are omitted cleanly if disabled in store settings.
 */
export function buildMobileDockContactChannels(params: {
  lang: StorefrontLang;
  hotline: string;
  messengerUrl?: string;
  imoUrl?: string;
  refCode?: string;
}): DockContactAction[] {
  const { lang, hotline, messengerUrl, imoUrl, refCode } = params;
  const rawPhone = hotline.replace(/[^0-9]/g, "");
  const intlPhone = rawPhone.startsWith("88")
    ? rawPhone
    : rawPhone.startsWith("0")
      ? `88${rawPhone}`
      : `880${rawPhone}`;

  const whatsappMsg = encodeURIComponent(
    buildInquiryGreetingText(lang, refCode || undefined)
  );
  const smsMsg = encodeURIComponent(
    lang === "bn"
      ? `আসসালামু আলাইকুম, আমি গুড় অর্ডার করতে চাই। ${refCode ? `[Ref: ${refCode}]` : ""}`
      : `Hello, I would like to order molasses. ${refCode ? `[Ref: ${refCode}]` : ""}`
  );

  const resolvedMessengerBaseUrl = resolveStorefrontMessengerBaseUrl(messengerUrl);
  const finalMessengerUrl = resolvedMessengerBaseUrl
    ? buildMessengerChatUrl(resolvedMessengerBaseUrl, {
        lang,
        refCode: refCode || undefined,
      })
    : "";
  const resolvedImoUrl = resolveStorefrontImoUrl(imoUrl);

  const phoneAction: DockContactAction = {
    id: "phone",
    label: lang === "bn" ? "কল করুন" : "Direct Call",
    tooltip:
      lang === "bn"
        ? `সরাসরি কথা বলুন (${hotline})`
        : `Call hotline (${hotline})`,
    ariaLabel:
      lang === "bn"
        ? `সরাসরি ফোন করুন: ${hotline}`
        : `Direct Call: ${hotline}`,
    href: `tel:${rawPhone}`,
    external: false,
  };

  const whatsappAction: DockContactAction = {
    id: "whatsapp",
    label: lang === "bn" ? "হোয়াটসঅ্যাপ" : "WhatsApp",
    tooltip:
      lang === "bn" ? "মেসেজে দ্রুত অর্ডার" : "Chat & order via WhatsApp",
    ariaLabel:
      lang === "bn"
        ? "হোয়াটসঅ্যাপে মেসেজ ও অর্ডার করুন"
        : "Chat & order on WhatsApp",
    href: `https://wa.me/${intlPhone}?text=${whatsappMsg}`,
    external: true,
  };

  const messengerAction: DockContactAction | null = finalMessengerUrl
    ? {
        id: "messenger",
        label: lang === "bn" ? "মেসেঞ্জার" : "Messenger",
        tooltip:
          lang === "bn"
            ? "ফেসবুক ইনবক্সে অর্ডার"
            : "Order via Facebook inbox",
        ariaLabel:
          lang === "bn"
            ? "ফেসবুক মেসেঞ্জারে ইনবক্স করুন"
            : "Chat on Facebook Messenger",
        href: finalMessengerUrl,
        external: true,
      }
    : null;

  const imoAction: DockContactAction | null = resolvedImoUrl
    ? {
        id: "imo",
        label: lang === "bn" ? "ইমো" : "IMO",
        tooltip:
          lang === "bn" ? "ফ্রি কল ও চ্যাট" : "Free voice call & chat",
        ariaLabel:
          lang === "bn" ? "ইমোতে ফ্রি কল ও চ্যাট করুন" : "Call & chat on IMO",
        href: resolvedImoUrl,
        external: true,
      }
    : null;

  const smsAction: DockContactAction = {
    id: "sms",
    label: lang === "bn" ? "এসএমএস" : "SMS",
    tooltip:
      lang === "bn" ? "নেট ছাড়াই এসএমএস অর্ডার" : "Offline SMS order",
    ariaLabel:
      lang === "bn" ? "অফলাইন এসএমএস পাঠান" : "Send offline SMS order",
    href: `sms:${rawPhone}?body=${smsMsg}`,
    external: false,
  };

  if (imoAction && messengerAction) {
    return [imoAction, whatsappAction, phoneAction, messengerAction, smsAction];
  }
  if (messengerAction) {
    return [whatsappAction, phoneAction, messengerAction, smsAction];
  }
  if (imoAction) {
    return [imoAction, whatsappAction, phoneAction, smsAction];
  }
  return [whatsappAction, phoneAction, smsAction];
}

export type CartDockPhase = "cta" | "price";

export interface CartDockDisplay {
  mode: "empty" | "cta" | "price";
  text: string;
}

export const CART_DOCK_LOOP_INTERVAL_MS = 2200;

const emptySubscribe = () => () => {};

/** Formats the cart subtotal for the compact mobile dock label without a space after ৳. */
export function formatMobileDockPrice(amount: number, lang: StorefrontLang): string {
  const safeAmount = Number.isFinite(amount) ? Math.max(0, Math.round(amount)) : 0;
  const formatted = safeAmount.toLocaleString("en-US");
  return lang === "bn" ? `৳${toBnNumber(formatted)}` : `৳${formatted}`;
}

/** Advances the cart dock label loop between the confirm-order CTA and the subtotal price. */
export function getNextCartDockPhase(current: CartDockPhase): CartDockPhase {
  return current === "cta" ? "price" : "cta";
}

/** Resolves the text and visual mode shown under the mobile dock cart icon. */
export function resolveCartDockDisplay(params: {
  quantity: number;
  subtotal: number;
  lang: StorefrontLang;
  phase: CartDockPhase;
  shouldReduceMotion: boolean;
}): CartDockDisplay {
  const { quantity, subtotal, lang, phase, shouldReduceMotion } = params;
  if (quantity <= 0) {
    return {
      mode: "empty",
      text: lang === "bn" ? "কার্ট" : "Cart",
    };
  }

  const activePhase: CartDockPhase = shouldReduceMotion ? "cta" : phase;
  if (activePhase === "price") {
    return {
      mode: "price",
      text: formatMobileDockPrice(subtotal, lang),
    };
  }

  return {
    mode: "cta",
    text: STOREFRONT_TEXT[lang].confirmOrderBtn,
  };
}

interface CartDockLoopLabelProps {
  quantity: number;
  subtotal: number;
  lang: StorefrontLang;
  shouldReduceMotion: boolean;
}

/**
 * Alternates between "Confirm Order" and the cart subtotal under the cart icon
 * while items are in the cart, pausing when hidden or when reduced motion is enabled.
 */
function CartDockLoopLabel({
  quantity,
  subtotal,
  lang,
  shouldReduceMotion,
}: CartDockLoopLabelProps) {
  const [phase, setPhase] = useState<CartDockPhase>("cta");

  useEffect(() => {
    if (shouldReduceMotion) return;

    let timerId: ReturnType<typeof setInterval> | null = null;

    const startLoop = () => {
      if (timerId !== null) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return;
      }
      timerId = setInterval(() => {
        setPhase((prev) => getNextCartDockPhase(prev));
      }, CART_DOCK_LOOP_INTERVAL_MS);
    };

    const stopLoop = () => {
      if (timerId !== null) {
        clearInterval(timerId);
        timerId = null;
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        startLoop();
      } else {
        stopLoop();
      }
    };

    startLoop();
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      stopLoop();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [shouldReduceMotion]);

  const display = resolveCartDockDisplay({
    quantity,
    subtotal,
    lang,
    phase,
    shouldReduceMotion,
  });

  const isCta = display.mode === "cta";
  const slideMotionProps = shouldReduceMotion
    ? {}
    : {
        initial: { opacity: 0, y: 6 },
        animate: {
          opacity: 1,
          y: 0,
          transition: { duration: 0.24, ease: [0.22, 1, 0.36, 1] as const },
        },
        exit: {
          opacity: 0,
          y: -6,
          transition: { duration: 0.16, ease: "easeIn" as const },
        },
      };

  return (
    <span
      aria-hidden="true"
      className="relative mt-1 h-4 w-full flex items-center justify-center overflow-hidden px-0.5"
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={display.mode}
          {...slideMotionProps}
          className={`inline-block max-w-full truncate whitespace-nowrap tracking-tight leading-4 ${
            isCta
              ? "text-[10.5px] min-[360px]:text-[11px] font-semibold text-amber-800 dark:text-amber-300"
              : "text-[11px] font-bold tabular-nums text-stone-900 dark:text-stone-100"
          }`}
        >
          {display.text}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

function DockChannelIcon({ id }: { id: DockContactChannelId }) {
  switch (id) {
    case "phone":
      return <Phone className="w-5 h-5 text-emerald-600" aria-hidden="true" strokeWidth={2.1} />;
    case "whatsapp":
      return (
        <MessageCircle
          className="w-5 h-5 text-[#16a34a] fill-[#25D366]/15"
          aria-hidden="true"
          strokeWidth={2.1}
        />
      );
    case "messenger":
      return (
        <svg className="w-5 h-5 fill-[#0084FF]" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 2C6.36 2 2 6.13 2 11.7c0 2.91 1.2 5.42 3.16 7.15V22l3.03-1.67c1.17.33 2.44.52 3.81.52 5.64 0 10-4.13 10-9.7S17.64 2 12 2zm1.06 13.06l-2.58-2.75-5.04 2.75 5.54-5.88 2.65 2.75 4.97-2.75-5.54 5.88z" />
        </svg>
      );
    case "imo":
      return (
        <span
          className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-sky-500/15 text-sky-600 font-extrabold text-[10px] tracking-tighter leading-none"
          aria-hidden="true"
        >
          imo
        </span>
      );
    case "sms":
      return (
        <MessageSquare className="w-5 h-5 text-amber-600" aria-hidden="true" strokeWidth={2.1} />
      );
  }
}

export function MobileDock({
  lang,
  defaultHotline = "01843557389",
  storeName,
  logoUrl,
  messengerUrl,
  imoUrl,
  activeSection = "intro",
  scrollContainerRef,
  onIntroClick,
  onCheckoutClick,
}: MobileDockProps) {
  const dispatch = useAppDispatch();
  const cartTotalQuantity = useAppSelector(selectCartTotalQuantity);
  const cartSubtotal = useAppSelector(selectCartSubtotal);
  const mounted = React.useSyncExternalStore(emptySubscribe, () => true, () => false);
  const displayCartQuantity = mounted ? cartTotalQuantity : 0;
  const displayCartSubtotal = mounted ? cartSubtotal : 0;
  const shouldReduceMotion = Boolean(useReducedMotion());

  const [isVisible, setIsVisible] = useState(true);
  const [isContactMenuOpen, setIsContactMenuOpen] = useState(false);
  const [copiedHotline, setCopiedHotline] = useState(false);

  const lastScrollY = useRef(0);
  const idleTimerRef = useRef<NodeJS.Timeout | null>(null);
  const copyTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const callTriggerRef = useRef<HTMLButtonElement | null>(null);

  const inquiryRef = React.useMemo(
    () => (mounted ? getOrGenerateInquiryRefCode("W") : ""),
    [mounted]
  );

  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current) {
        clearTimeout(copyTimeoutRef.current);
      }
    };
  }, []);

  // Smart Auto-Hide on Scroll Down, Reveal immediately on Scroll Up or 5s after scrolling stops
  useEffect(() => {
    const handleScrollDelta = (currentY: number) => {
      const delta = currentY - lastScrollY.current;
      if (currentY <= 30) {
        setIsVisible(true);
      } else if (delta > 12) {
        setIsVisible(false);
      } else if (delta < -8) {
        setIsVisible(true);
      }
      lastScrollY.current = currentY;

      // Automatically show bottom bar after 5 seconds of end of scrolling
      if (idleTimerRef.current) {
        clearTimeout(idleTimerRef.current);
      }
      idleTimerRef.current = setTimeout(() => {
        setIsVisible(true);
      }, 5000);
    };

    const container = scrollContainerRef?.current;

    const onContainerScroll = () => {
      if (container) handleScrollDelta(container.scrollTop);
    };

    const onWindowScroll = () => {
      handleScrollDelta(window.scrollY);
    };

    if (container) {
      container.addEventListener("scroll", onContainerScroll, { passive: true });
    }
    window.addEventListener("scroll", onWindowScroll, { passive: true });

    // Also observe the overview section if present
    const overviewEl = document.getElementById("storefront-overview");
    const onOverviewScroll = () => {
      if (overviewEl) handleScrollDelta(overviewEl.scrollTop);
    };
    if (overviewEl) {
      overviewEl.addEventListener("scroll", onOverviewScroll, { passive: true });
    }

    return () => {
      if (idleTimerRef.current) {
        clearTimeout(idleTimerRef.current);
      }
      if (container) {
        container.removeEventListener("scroll", onContainerScroll);
      }
      window.removeEventListener("scroll", onWindowScroll);
      if (overviewEl) {
        overviewEl.removeEventListener("scroll", onOverviewScroll);
      }
    };
  }, [scrollContainerRef]);

  const closeContactMenu = useCallback(() => {
    setIsContactMenuOpen(false);
  }, []);

  // Close radial menu on Escape key and return focus to trigger
  useEffect(() => {
    if (!isContactMenuOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setIsContactMenuOpen(false);
        callTriggerRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isContactMenuOpen]);

  const t = STOREFRONT_TEXT[lang];
  const displayName = storeName || t.storeName;
  const formattedCartPrice = formatMobileDockPrice(displayCartSubtotal, lang);
  const resolvedMessengerBaseUrl = resolveStorefrontMessengerBaseUrl(messengerUrl);

  const contactActions = buildMobileDockContactChannels({
    lang,
    hotline: defaultHotline,
    messengerUrl,
    imoUrl,
    refCode: inquiryRef || undefined,
  });
  const arcOffsets = getRadialArcOffsets(contactActions.length);

  const handleHomeClick = () => {
    if (isContactMenuOpen) {
      closeContactMenu();
    }
    if (onIntroClick) {
      onIntroClick();
    } else {
      const introEl =
        document.getElementById("intro") ||
        document.getElementById("storefront-overview") ||
        document.getElementById("contact");
      if (introEl) {
        introEl.scrollIntoView({ behavior: shouldReduceMotion ? "auto" : "smooth" });
      } else {
        window.scrollTo({ top: 0, behavior: shouldReduceMotion ? "auto" : "smooth" });
      }
    }
  };

  const handleCartClick = () => {
    if (isContactMenuOpen) {
      closeContactMenu();
    }
    if (displayCartQuantity > 0) {
      if (activeSection === "checkout") {
        const orderFormEl = document.getElementById("order-form");
        if (orderFormEl) {
          orderFormEl.scrollIntoView({
            behavior: shouldReduceMotion ? "auto" : "smooth",
            block: "start",
          });
          return;
        }
      }
      if (onCheckoutClick) {
        onCheckoutClick();
        return;
      }
    }
    dispatch(openCart());
  };

  const handleToggleContactMenu = () => {
    setIsVisible(true);
    setIsContactMenuOpen((prev) => !prev);
  };

  const handleChannelClick = (
    channel: DockContactChannelId,
    e: React.MouseEvent<HTMLAnchorElement>
  ) => {
    const activeRefCode = inquiryRef || getOrGenerateInquiryRefCode("W");
    if (channel === "messenger" && resolvedMessengerBaseUrl) {
      e.currentTarget.href = buildMessengerChatUrl(resolvedMessengerBaseUrl, {
        lang,
        refCode: activeRefCode,
      });
    }
    trackContact({
      channel,
      refCode: activeRefCode,
      customData: {
        source: "mobile_dock",
        hotline: defaultHotline,
        storeName: displayName,
      },
    });
    setIsContactMenuOpen(false);
  };

  const handleCopyHotline = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
        throw new Error("Clipboard API unavailable");
      }
      await navigator.clipboard.writeText(defaultHotline);
      if (copyTimeoutRef.current) {
        clearTimeout(copyTimeoutRef.current);
      }
      setCopiedHotline(true);
      toast.success(
        lang === "bn"
          ? `হটলাইন নম্বর কপি হয়েছে: ${defaultHotline}`
          : `Hotline copied to clipboard: ${defaultHotline}`,
        { duration: 2500 }
      );
      copyTimeoutRef.current = setTimeout(() => {
        setCopiedHotline(false);
        copyTimeoutRef.current = null;
      }, 2200);
    } catch {
      toast.error(
        lang === "bn"
          ? "নম্বর কপি করা সম্ভব হয়নি"
          : "Could not copy hotline number"
      );
    }
  };

  const cartAriaLabel =
    displayCartQuantity > 0
      ? lang === "bn"
        ? `অর্ডার নিশ্চিত করুন ও কার্ট, ${toBnNumber(displayCartQuantity)}টি পণ্য, মোট ${formattedCartPrice}`
        : `Confirm Order & Cart, ${displayCartQuantity} items, total ${formattedCartPrice}`
      : lang === "bn"
      ? "শপিং কার্ট খুলুন"
      : "Open shopping cart";

  const effectiveVisible = isVisible || isContactMenuOpen;

  return (
    <div
      data-mobile-dock="true"
      className="fixed bottom-0 inset-x-0 z-40 sm:hidden w-full pointer-events-none"
    >
      {/* Blurred dark backdrop when radial contact menu is open */}
      <AnimatePresence>
        {isContactMenuOpen && (
          <motion.div
            key="mobile-dock-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={
              shouldReduceMotion ? { duration: 0 } : { duration: 0.2, ease: "easeOut" }
            }
            onClick={closeContactMenu}
            aria-hidden="true"
            className="fixed inset-0 z-0 bg-stone-950/60 backdrop-blur-md pointer-events-auto"
          />
        )}
      </AnimatePresence>

      <motion.nav
        initial={false}
        animate={{
          y: effectiveVisible ? 0 : "100%",
        }}
        transition={
          shouldReduceMotion
            ? { duration: 0 }
            : { duration: 0.2, ease: "easeOut" }
        }
        className="pointer-events-auto relative z-10 w-full bg-[#faf8f5]/95 dark:bg-[#141210]/95 backdrop-blur-xl border-t border-stone-200/90 dark:border-stone-800 shadow-sm select-none pb-[env(safe-area-inset-bottom,0px)]"
        aria-label="Mobile Store Navigation"
      >
        {/* Radial Speed-Dial Arc Menu (positioned directly above the bottom bar) */}
        <AnimatePresence>
          {isContactMenuOpen && (
            <motion.div
              key="mobile-dock-contact-menu"
              id="mobile-dock-contact-menu"
              role="menu"
              aria-label={lang === "bn" ? "যোগাযোগের মাধ্যমসমূহ" : "Contact options"}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={shouldReduceMotion ? { duration: 0 } : { duration: 0.16 }}
              className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 w-full max-w-sm"
            >
              {/* Subtle Hotline & Hours Copy Pill above the arc */}
              <motion.div
                initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 10, scale: 0.94 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.94 }}
                transition={
                  shouldReduceMotion
                    ? { duration: 0 }
                    : { duration: 0.2, delay: 0.05, ease: [0.22, 1, 0.36, 1] }
                }
                style={{ bottom: 266 }}
                className="pointer-events-auto absolute left-1/2 -translate-x-1/2"
              >
                <button
                  type="button"
                  onClick={handleCopyHotline}
                  title={
                    lang === "bn"
                      ? "হটলাইন নম্বর কপি করতে ট্যাপ করুন"
                      : "Tap to copy hotline number"
                  }
                  aria-label={
                    copiedHotline
                      ? lang === "bn"
                        ? "হটলাইন নম্বর কপি হয়েছে"
                        : "Hotline number copied"
                      : lang === "bn"
                        ? `হটলাইন ${defaultHotline} কপি করুন`
                        : `Copy hotline ${defaultHotline}`
                  }
                  className="inline-flex items-center gap-2 rounded-full bg-stone-900/90 hover:bg-stone-900 text-stone-100 border border-white/15 px-3.5 py-1.5 shadow-lg backdrop-blur-md text-[11px] font-medium whitespace-nowrap touch-manipulation cursor-pointer active:scale-95 transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shrink-0" aria-hidden="true" />
                  <span className="font-mono font-bold tracking-tight text-white">
                    {defaultHotline}
                  </span>
                  <span className="text-stone-400" aria-hidden="true">•</span>
                  <span className="text-stone-300">
                    {lang === "bn" ? "সকাল ৮–রাত ১০" : "8AM–10PM"}
                  </span>
                  {copiedHotline ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-stone-300 shrink-0" aria-hidden="true" />
                  )}
                </button>
              </motion.div>

              {/* Radial Arc Channel Items */}
              {contactActions.map((item, idx) => {
                const offset = arcOffsets[idx] || { x: 0, y: -120 };
                // Origin is centered horizontally and 14px above nav top border (center of elevated X FAB)
                const bottomPx = Math.abs(offset.y) + 14;
                const centerIdx = (contactActions.length - 1) / 2;
                const distFromCenter = Math.abs(idx - centerIdx);
                const staggerDelay = shouldReduceMotion ? 0 : distFromCenter * 0.035;

                return (
                  <motion.div
                    key={item.id}
                    initial={
                      shouldReduceMotion
                        ? { opacity: 1, x: offset.x, y: 0, scale: 1 }
                        : { opacity: 0, x: 0, y: 36, scale: 0.4 }
                    }
                    animate={{
                      opacity: 1,
                      x: offset.x,
                      y: 0,
                      scale: 1,
                    }}
                    exit={
                      shouldReduceMotion
                        ? { opacity: 0 }
                        : {
                            opacity: 0,
                            x: 0,
                            y: 28,
                            scale: 0.5,
                            transition: { duration: 0.14, ease: "easeIn" },
                          }
                    }
                    transition={
                      shouldReduceMotion
                        ? { duration: 0 }
                        : {
                            type: "spring",
                            stiffness: 420,
                            damping: 26,
                            delay: staggerDelay,
                          }
                    }
                    style={{
                      bottom: bottomPx,
                      left: "50%",
                    }}
                    className="pointer-events-auto absolute -translate-x-1/2 flex flex-col items-center"
                  >
                    <a
                      href={item.href}
                      role="menuitem"
                      target={item.external ? "_blank" : undefined}
                      rel={item.external ? "noopener noreferrer" : undefined}
                      onClick={(e) => handleChannelClick(item.id, e)}
                      aria-label={item.ariaLabel}
                      title={item.tooltip}
                      className="group relative flex flex-col items-center touch-manipulation cursor-pointer focus-visible:outline-none"
                    >
                      {/* Extended detail tooltip on hover / keyboard focus */}
                      <span
                        role="tooltip"
                        className="pointer-events-none absolute bottom-full mb-2 left-1/2 -translate-x-1/2 opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 group-focus-visible:opacity-100 group-focus-visible:translate-y-0 transition-all duration-150 z-20 whitespace-nowrap rounded-lg bg-stone-950/95 text-stone-100 text-[10.5px] font-medium leading-none px-2.5 py-1.5 shadow-xl border border-white/15"
                      >
                        {item.tooltip}
                        <span
                          aria-hidden="true"
                          className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-2 h-2 rotate-45 bg-stone-950/95 border-r border-b border-white/15"
                        />
                      </span>

                      <span className="w-12 h-12 rounded-full bg-white text-stone-900 shadow-[0_8px_22px_rgba(0,0,0,0.28)] border border-white/90 flex items-center justify-center group-active:scale-90 group-hover:scale-105 transition-transform group-focus-visible:ring-2 group-focus-visible:ring-emerald-400">
                        <DockChannelIcon id={item.id} />
                      </span>

                      {/* Always-visible tooltip badge attached to the icon */}
                      <span className="relative mt-2.5 rounded-full bg-stone-900/95 text-white text-[11px] font-semibold tracking-tight leading-none px-2.5 py-1 shadow-lg border border-white/15 whitespace-nowrap">
                        <span
                          aria-hidden="true"
                          className="absolute -top-1 left-1/2 -translate-x-1/2 w-2 h-2 rotate-45 bg-stone-900/95 border-l border-t border-white/15"
                        />
                        <span className="relative">{item.label}</span>
                      </span>
                    </a>
                  </motion.div>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>

        <div className="grid grid-cols-3 items-center w-full max-w-sm mx-auto h-14 sm:h-15 px-2">
          {/* 1. Home Tab */}
          <button
            type="button"
            onClick={handleHomeClick}
            title={lang === "bn" ? `${displayName} - হোম` : `${displayName} - Home`}
            aria-label={lang === "bn" ? `${displayName} - হোম` : `${displayName} - Home`}
            className={`flex flex-col items-center justify-center h-full py-1 relative touch-manipulation cursor-pointer transition-colors active:opacity-75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-700/70 dark:focus-visible:ring-amber-400/70 focus-visible:ring-inset rounded-lg ${
              activeSection === "intro"
                ? "text-stone-900 dark:text-stone-100 font-semibold"
                : "text-stone-500 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100"
            }`}
          >
            <div className="relative flex items-center justify-center">
              {logoUrl ? (
                <div
                  className={`w-6 h-6 shrink-0 flex items-center justify-center transition-opacity ${
                    activeSection === "intro" ? "opacity-100" : "opacity-75"
                  }`}
                >
                  <Image
                    src={logoUrl}
                    loader={isImageKitUrl(logoUrl) ? imageKitLoader : undefined}
                    alt={displayName}
                    width={24}
                    height={24}
                    loading="eager"
                    className="w-full h-full object-contain"
                  />
                </div>
              ) : (
                <Home
                  className="w-5 h-5"
                  aria-hidden="true"
                  strokeWidth={activeSection === "intro" ? 2.2 : 1.75}
                />
              )}
            </div>
            <span className="text-[11px] mt-1.5 tracking-tight leading-none">
              {lang === "bn" ? "হোম" : "Home"}
            </span>
            {activeSection === "intro" && (
              <span className="absolute bottom-1 w-1 h-1 rounded-full bg-amber-800 dark:bg-amber-400" />
            )}
          </button>

          {/* 2. Center Call & Chat Speed-Dial Trigger / Elevated X FAB */}
          <div className="relative flex items-center justify-center h-full">
            <button
              ref={callTriggerRef}
              type="button"
              onClick={handleToggleContactMenu}
              aria-expanded={isContactMenuOpen}
              aria-haspopup="menu"
              aria-controls="mobile-dock-contact-menu"
              title={
                isContactMenuOpen
                  ? lang === "bn"
                    ? "যোগাযোগ মেনু বন্ধ করুন"
                    : "Close contact menu"
                  : lang === "bn"
                    ? "কল, হোয়াটসঅ্যাপ ও চ্যাট অপশন"
                    : "Call, WhatsApp & chat options"
              }
              aria-label={
                isContactMenuOpen
                  ? lang === "bn"
                    ? "যোগাযোগ মেনু বন্ধ করুন"
                    : "Close contact menu"
                  : lang === "bn"
                    ? "কল ও চ্যাট অপশন খুলুন"
                    : "Open call and chat options"
              }
              className={`group flex flex-col items-center justify-center w-full h-full py-1 relative touch-manipulation cursor-pointer rounded-lg focus-visible:outline-none ${
                isContactMenuOpen
                  ? "text-emerald-700 dark:text-emerald-400"
                  : "text-stone-500 dark:text-stone-400 hover:text-emerald-700 dark:hover:text-emerald-400 transition-colors active:opacity-75 focus-visible:ring-2 focus-visible:ring-emerald-700/70 dark:focus-visible:ring-emerald-400/70 focus-visible:ring-inset"
              }`}
            >
              {/* Closed state: Call icon + label smoothly lifts & fades into the rising FAB */}
              <motion.div
                initial={false}
                animate={
                  isContactMenuOpen
                    ? { opacity: 0, scale: 0.72, y: -12 }
                    : { opacity: 1, scale: 1, y: 0 }
                }
                transition={
                  shouldReduceMotion
                    ? { duration: 0 }
                    : isContactMenuOpen
                      ? { duration: 0.14, ease: "easeOut" }
                      : { duration: 0.2, delay: 0.06, ease: [0.22, 1, 0.36, 1] }
                }
                aria-hidden={isContactMenuOpen}
                className="flex flex-col items-center justify-center pointer-events-none"
              >
                <div className="relative flex items-center justify-center">
                  <Phone
                    className="w-5 h-5 text-emerald-700 dark:text-emerald-400"
                    aria-hidden="true"
                    strokeWidth={1.75}
                  />
                  <span className="absolute -top-0.5 -right-0.5 flex h-1.5 w-1.5" aria-hidden="true">
                    <span className="inline-flex rounded-full h-1.5 w-1.5 bg-emerald-600" />
                  </span>
                </div>
                <span className="text-[11px] mt-1.5 font-medium tracking-tight leading-none whitespace-nowrap text-emerald-700 dark:text-emerald-400">
                  {lang === "bn" ? "কল ও চ্যাট" : "Call & Chat"}
                </span>
              </motion.div>

              {/* Open state: Elevated emerald circle rises & twists smoothly into X */}
              <span className="pointer-events-none absolute -top-5 left-1/2 -translate-x-1/2">
                <AnimatePresence initial={false}>
                  {isContactMenuOpen && (
                    <motion.span
                      key="mobile-dock-close-fab"
                      initial={
                        shouldReduceMotion
                          ? { opacity: 1, scale: 1, y: 0 }
                          : { opacity: 0, scale: 0.45, y: 24 }
                      }
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={
                        shouldReduceMotion
                          ? { opacity: 0 }
                          : { opacity: 0, scale: 0.45, y: 24 }
                      }
                      transition={
                        shouldReduceMotion
                          ? { duration: 0 }
                          : { type: "spring", stiffness: 460, damping: 28, mass: 0.8 }
                      }
                      className="pointer-events-auto w-13 h-13 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white border-[3px] border-[#faf8f5] dark:border-[#141210] shadow-[0_8px_24px_rgba(5,150,105,0.45)] flex items-center justify-center group-active:scale-95 group-focus-visible:ring-2 group-focus-visible:ring-emerald-400"
                    >
                      <motion.span
                        initial={shouldReduceMotion ? false : { rotate: -90, opacity: 0.4 }}
                        animate={{ rotate: 0, opacity: 1 }}
                        exit={shouldReduceMotion ? { opacity: 0 } : { rotate: 90, opacity: 0 }}
                        transition={
                          shouldReduceMotion
                            ? { duration: 0 }
                            : { duration: 0.22, ease: [0.22, 1, 0.36, 1] }
                        }
                        className="flex items-center justify-center"
                      >
                        <X className="w-6 h-6" aria-hidden="true" strokeWidth={2.5} />
                      </motion.span>
                    </motion.span>
                  )}
                </AnimatePresence>
              </span>
            </button>
          </div>

          {/* 3. Cart / Order Tab */}
          <button
            type="button"
            onClick={handleCartClick}
            title={cartAriaLabel}
            aria-label={cartAriaLabel}
            className={`flex flex-col items-center justify-center h-full py-1 min-w-0 relative touch-manipulation cursor-pointer transition-colors active:opacity-75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-700/70 dark:focus-visible:ring-amber-400/70 focus-visible:ring-inset rounded-lg ${
              displayCartQuantity > 0 || activeSection === "checkout"
                ? "text-stone-900 dark:text-stone-100 font-semibold"
                : "text-stone-500 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100"
            }`}
          >
            <div className="relative flex items-center justify-center">
              <ShoppingBag
                className={`w-5 h-5 ${displayCartQuantity > 0 ? "text-amber-800 dark:text-amber-400" : ""}`}
                aria-hidden="true"
                strokeWidth={displayCartQuantity > 0 || activeSection === "checkout" ? 2.2 : 1.75}
              />
              {displayCartQuantity > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute -top-1.5 -right-2.5 bg-amber-800 dark:bg-amber-600 text-white text-[10px] font-bold rounded-full h-4 min-w-[16px] px-1 flex items-center justify-center shadow-xs tabular-nums"
                >
                  {displayCartQuantity}
                </span>
              )}
            </div>
            {displayCartQuantity > 0 ? (
              <CartDockLoopLabel
                quantity={displayCartQuantity}
                subtotal={displayCartSubtotal}
                lang={lang}
                shouldReduceMotion={shouldReduceMotion}
              />
            ) : (
              <span className="text-[11px] mt-1.5 tracking-tight leading-none whitespace-nowrap">
                {lang === "bn" ? "কার্ট" : "Cart"}
              </span>
            )}
            {activeSection === "checkout" && (
              <span className="absolute bottom-0.5 w-1 h-1 rounded-full bg-amber-800 dark:bg-amber-400" />
            )}
          </button>
        </div>
      </motion.nav>
    </div>
  );
}
