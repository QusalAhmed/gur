"use client";

import React, { useState, useEffect, useMemo } from "react";
import Image from "next/image";
import { imageKitLoader, isImageKitUrl } from "@/lib/imagekit/loader";
import { useRouter } from "next/navigation";
import { motion } from "motion/react";
import {
  useReactTable,
  getCoreRowModel,
  flexRender,
  createColumnHelper,
  type ColumnDef,
} from "@tanstack/react-table";
import { useForm, useStore } from "@tanstack/react-form";
import {
  ShoppingBag,
  Trash2,
  Plus,
  Minus,
  ShieldCheck,
  Truck,
  Phone,
  PhoneCall,
  User,
  MapPin,
  FileText,
  Loader2,
  ArrowRight,
  ArrowUp,
  ChevronUp,
  AlertCircle,
  Leaf,
  CheckCircle2,
} from "lucide-react";
import { toast } from "sonner";
import {
  StorefrontLang,
  STOREFRONT_TEXT,
  formatStorePrice,
  formatStoreItemUnit,
} from "@/lib/storefront-i18n";
import { markReturningCustomer } from "@/lib/storefront-intro";
import { useAppDispatch, useAppSelector, useAppStore } from "@/lib/redux/hooks";
import {
  selectCartItems,
  selectCartSubtotal,
  selectCartTotalQuantity,
  selectCartTotalWeightKg,
  incrementQuantity,
  decrementQuantity,
  removeFromCart,
  clearCart,
  CartItem,
} from "@/lib/redux/slices/cart-slice";
import { useCreateOrderMutation, ORDER_QUERY_KEY } from "@/hooks/use-order";
import { useQueryClient } from "@tanstack/react-query";
import { useAutoSyncIncompleteOrder } from "@/hooks/use-auto-sync-incomplete-order";
import { getOrCreateDraftSession } from "@/lib/storefront-draft";
import { isValidBdPhone, parseBdPhone } from "@/lib/phone";
import { FormFieldError } from "@/components/ui/tanstack-form";
import { SlidingNumber } from "@/components/ui/sliding-number";
import type { Order } from "@/types/order";
import { type DeliveryChargeConfig } from "@/lib/delivery-charge";
import { useDeliveryCharge } from "@/hooks/use-delivery-charge";
import {
  trackInitiateCheckout,
  trackAddToCart,
  resetInitiateCheckoutTracking,
  generateEventId,
  getClientFbpAndFbc,
  sendCapiClientEvent,
} from "@/lib/facebook-pixel";
import {
  claritySetTag,
  clarityTrackEvent,
  clarityUpgrade,
} from "@/lib/clarity";

interface AutoSyncOrderWatcherProps {
  form: any;
  deliveryZone: "inside_dhaka" | "outside_dhaka";
  cartItems: any[];
  enabled: boolean;
  isOrderProcessing: boolean;
  draftOrderIdRef: React.MutableRefObject<string | null>;
  clearDraftRef: React.MutableRefObject<() => void>;
  cancelPendingSyncRef: React.MutableRefObject<() => void>;
  beginOrderSubmitRef: React.MutableRefObject<() => void>;
  endOrderSubmitRef: React.MutableRefObject<() => void>;
  triggerSyncNowRef: React.MutableRefObject<() => void>;
}

/**
 * Isolated non-visual watcher that handles incomplete order draft auto-syncing.
 * By subscribing to form values inside this null-returning sub-component,
 * keystrokes in order form fields do not cause the entire CheckoutSection to re-render.
 */
function AutoSyncOrderWatcher({
  form,
  deliveryZone,
  cartItems,
  enabled,
  isOrderProcessing,
  draftOrderIdRef,
  clearDraftRef,
  cancelPendingSyncRef,
  beginOrderSubmitRef,
  endOrderSubmitRef,
  triggerSyncNowRef,
}: AutoSyncOrderWatcherProps) {
  const router = useRouter();
  const formValues = useStore(form.store, (state: any) => state.values);

  const formattedItems = useMemo(
    () =>
      cartItems.map((item) => ({
        productId: item.productId,
        productName: item.productName,
        variantId: item.variantId,
        variantName: item.variantName,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
      })),
    [cartItems]
  );

  const {
    draftOrderId,
    triggerSyncNow,
    cancelPendingSync,
    beginOrderSubmit,
    endOrderSubmit,
    clearDraft,
  } = useAutoSyncIncompleteOrder({
    customerPhone: formValues.customerPhone,
    customerName: formValues.customerName,
    addressLine: formValues.addressLine,
    customerNote: formValues.customerNote,
    deliveryZone,
    items: formattedItems,
    enabled,
    isSubmitting: isOrderProcessing,
    debounceMs: 1500,
  });

  useEffect(() => {
    draftOrderIdRef.current = draftOrderId;
    if (draftOrderId) {
      router.prefetch(`/order-confirmed/${draftOrderId}`);
    }
  }, [draftOrderId, router, draftOrderIdRef]);

  useEffect(() => {
    triggerSyncNowRef.current = triggerSyncNow;
    cancelPendingSyncRef.current = cancelPendingSync;
    beginOrderSubmitRef.current = beginOrderSubmit;
    endOrderSubmitRef.current = endOrderSubmit;
    clearDraftRef.current = clearDraft;
  }, [
    triggerSyncNow,
    cancelPendingSync,
    beginOrderSubmit,
    endOrderSubmit,
    clearDraft,
    triggerSyncNowRef,
    cancelPendingSyncRef,
    beginOrderSubmitRef,
    endOrderSubmitRef,
    clearDraftRef,
  ]);

  return null;
}

interface CheckoutSectionProps {
  lang: StorefrontLang;
  hotline: string;
  onScrollToProducts: () => void;
  deliveryConfig?: DeliveryChargeConfig;
  children?: React.ReactNode;
}

export function CheckoutSection({
  lang,
  hotline = "01843557389",
  onScrollToProducts,
  deliveryConfig,
  children,
}: CheckoutSectionProps) {
  const router = useRouter();
  const dispatch = useAppDispatch();
  const cartItems = useAppSelector(selectCartItems);
  const cartSubtotal = useAppSelector(selectCartSubtotal);
  const cartTotalQuantity = useAppSelector(selectCartTotalQuantity);
  const cartTotalWeightKg = useAppSelector(selectCartTotalWeightKg);

  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  const displayCartItems = mounted ? cartItems : [];
  const displaySubtotal = mounted ? cartSubtotal : 0;
  const displayTotalQuantity = mounted ? cartTotalQuantity : 0;
  const displayTotalWeightKg = mounted ? cartTotalWeightKg : 0;

  const queryClient = useQueryClient();
  const [deliveryZone, setDeliveryZone] = useState<"inside_dhaka" | "outside_dhaka">("inside_dhaka");
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [submissionSuccess, setSubmissionSuccess] = useState<string | null>(null);
  const [isRedirecting, setIsRedirecting] = useState(false);

  const t = STOREFRONT_TEXT[lang];

  // Dynamic delivery charge calculated authoritatively using central rates & free delivery threshold
  const {
    fee: deliveryCharge,
    isFree: isFreeDelivery,
    config: deliveryConfigResolved,
  } = useDeliveryCharge({
    zone: deliveryZone,
    subtotal: displaySubtotal,
    hasItems: displayCartItems.length > 0,
    overrideConfig: deliveryConfig,
  });

  const grandTotal = displaySubtotal + deliveryCharge;
  const rawHotline = hotline.replace(/[^0-9]/g, "");

  const store = useAppStore();
  const clearDraftRef = React.useRef<() => void>(() => { });
  const draftOrderIdRef = React.useRef<string | null>(null);
  const cancelPendingSyncRef = React.useRef<() => void>(() => { });
  const beginOrderSubmitRef = React.useRef<() => void>(() => { });
  const endOrderSubmitRef = React.useRef<() => void>(() => { });
  const triggerSyncNowRef = React.useRef<() => void>(() => { });
  const formResetRef = React.useRef<() => void>(() => { });

  const triggerInitiateCheckout = React.useCallback(
    (phoneInput?: string) => {
      const cartState = store.getState().cart;
      const currentItems = cartState.items || [];
      if (currentItems.length === 0) return;

      const totalVal = currentItems.reduce(
        (sum, item) => sum + (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0),
        0
      );

      const itemsPayload = currentItems.map((item) => ({
        productId: item.productId,
        variantId: item.variantId,
        productName: item.productName,
        quantity: Number(item.quantity) || 1,
        unitPrice: Number(item.unitPrice) || 0,
      }));

      const { eventId, fired } = trackInitiateCheckout({
        items: itemsPayload,
        value: totalVal,
        phone: phoneInput?.trim() || undefined,
        currency: "BDT",
      });

      if (fired && eventId) {
        const { fbp, fbc } = getClientFbpAndFbc();
        sendCapiClientEvent("InitiateCheckout", {
          eventId,
          items: itemsPayload,
          value: totalVal,
          phone: phoneInput?.trim() || undefined,
          currency: "BDT",
          url: typeof window !== "undefined" ? window.location.href : undefined,
          fbp,
          fbc,
        });
      }
    },
    [store]
  );


  // TanStack Query Mutation: Create order with optimistic invalidation and redirection
  const createOrderMutation = useCreateOrderMutation({
    onSuccess: (result, variables) => {
      setIsRedirecting(true);
      // Mark visitor as a returning customer so onboarding tours don't auto-show again
      markReturningCustomer();
      // Clear draft tracking, Redux cart, and pixel checkout tracking upon confirmed placement
      clearDraftRef.current?.();
      dispatch(clearCart());
      resetInitiateCheckoutTracking();

      // Tag & upgrade conversion session in Clarity (no PII)
      claritySetTag("delivery_zone", variables.deliveryZone || deliveryZone);
      claritySetTag("order_placed", "true");
      clarityTrackEvent("purchase");
      clarityUpgrade("purchase");

      const successMsg = lang === "bn"
        ? `আপনার অর্ডারটি ডাটাবেজে সফলভাবে সংরক্ষিত হয়েছে! (অর্ডার নং: ${result.orderNumber})`
        : `Your order has been stored successfully in database! (Order #${result.orderNumber})`;

      setSubmissionSuccess(successMsg);
      setSubmissionError(null);

      // Trigger floating toast notification
      toast.success(
        lang === "bn" ? "অর্ডার গ্রহণ করা হয়েছে" : "Order Stored Successfully",
        {
          description: successMsg,
          duration: 6000,
        }
      );

      // Pre-seed TanStack Query cache so /order-confirmed/[id] renders immediately with zero network delay
      if (result.orderId && result.publicToken) {
        const customerName =
          result.customerName && result.customerName !== "Customer"
            ? result.customerName
            : variables.customerName && variables.customerName.trim() !== "Customer"
            ? variables.customerName.trim()
            : "";
        const customerPhone = result.phone || variables.customerPhone;
        queryClient.setQueryData<Order>(ORDER_QUERY_KEY(result.orderId), {
          id: result.orderNumber || result.orderId,
          order_number: result.orderNumber,
          status: result.status || "pending",
          customer: customerName,
          phone: customerPhone,
          recipient_name: customerName,
          shipping_phone: customerPhone,
          email: "",
          payment: "unpaid",
          fulfillment: "unfulfilled",
          method: "cod",
          channel: "web",
          subtotal: result.subtotal ?? 0,
          discount_total: 0,
          shipping_total: result.shippingTotal ?? 0,
          grand_total: result.grandTotal ?? 0,
          advance_paid: 0,
          amount_paid: 0,
          currency: "BDT",
          date: new Date().toISOString(),
          customer_note: variables.customerNote || "",
          address: {
            division: variables.division || "",
            district: variables.district || "",
            address_line: variables.addressLine || "",
            recipient_name: customerName,
            phone: customerPhone,
          },
          items: (variables.items || []).map((item, idx) => ({
            id: `item-${idx}`,
            sku: item.variantId || `SKU-${idx}`,
            product_id: item.productId,
            variant_id: item.variantId,
            product_name: item.productName,
            variant_name: item.variantName,
            quantity: item.quantity,
            unit_price: item.unitPrice,
            line_total: item.quantity * item.unitPrice,
          })),
          notes: [],
          events: [],
        });
      }

      if (result.orderId) {

        // Reset order form before redirecting to order completion page
        formResetRef.current?.();
        setDeliveryZone("inside_dhaka");

        const tokenQuery = result.publicToken ? `?token=${encodeURIComponent(result.publicToken)}` : "";
        const targetUrl = `/order-confirmed/${result.orderId}${tokenQuery}`;
        router.replace(targetUrl);

        // Immediate safety fallback: if router.replace hasn't committed within 250ms, navigate via location
        setTimeout(() => {
          if (typeof window !== "undefined" && !window.location.pathname.includes(result.orderId!)) {
            window.location.replace(targetUrl);
          }
        }, 250);
      } else {
        // Reset order form before redirecting
        formResetRef.current?.();
        setDeliveryZone("inside_dhaka");
        router.replace("/");
      }
    },
    onError: (err) => {
      setIsRedirecting(false);
      endOrderSubmitRef.current?.();
      const errMsg =
        err.message ||
        (lang === "bn"
          ? "অর্ডার প্রসেসিংয়ে সমস্যা হয়েছে। সরাসরি ফোনে যোগাযোগ করুন।"
          : "An unexpected error occurred. Please contact us via phone.");
      setSubmissionError(errMsg);
      setSubmissionSuccess(null);

      toast.error(
        lang === "bn" ? "অর্ডার ব্যর্থ হয়েছে" : "Order Failed",
        {
          description: errMsg,
        }
      );
    },
  });

const isSubmitting = createOrderMutation.isPending;

// =========================================================================
// 1. TanStack Table Configuration for Cart Summary (Clean 2-Column Structure)
// =========================================================================
const columnHelper = createColumnHelper<CartItem>();

const columns = useMemo<ColumnDef<CartItem, any>[]>(
  () => [
    // Column 1: Compound Item Card (Image, Title, Description, Unit Price, Pack, Stepper, Delete)
    columnHelper.display({
      id: "itemDetails",
      header: lang === "bn" ? "পণ্যের বিবরণ ও পরিমাণ" : "Item & Quantity",
      cell: (info) => {
        const item = info.row.original;
        const name = lang === "bn" ? item.productNameBn || item.productName : item.productName;
        const variant = lang === "bn" ? item.variantNameBn || item.variantName : item.variantName;
        const desc =
          (lang === "bn" ? item.descriptionBn || item.description : item.description) ||
          (lang === "bn"
            ? "গাছিদের সংগ্রহ করা তাজা ও নির্ভেজাল ঐতিহ্যবাহী খাঁটি গুড়।"
            : "Authentic artisanal pure handcrafted date jaggery.");

        return (
          <div className="flex items-start gap-2.5 sm:gap-3.5 py-2.5 pr-2">
            {/* Product Thumbnail Image */}
            <div className="relative w-14 h-14 sm:w-16 sm:h-16 rounded-xl overflow-hidden bg-amber-100 dark:bg-stone-800 shrink-0 border border-amber-300/80 dark:border-stone-700 shadow-xs">
              <Image
                src={item.image || "/images/products/blackstrap-drum.jpg"}
                loader={isImageKitUrl(item.image) ? imageKitLoader : undefined}
                alt={name}
                fill
                className="object-cover"
                sizes="(max-width: 640px) 56px, 64px"
              />
            </div>

            {/* Product Info & Controls Stack */}
            <div className="flex-1 min-w-0 space-y-1">
              {/* Title & Pack Badge */}
              <div className="flex items-baseline gap-1.5 flex-wrap">
                <span className="font-bold text-xs sm:text-sm text-stone-900 dark:text-stone-100 leading-tight">
                  {name}
                </span>
                <span className="inline-block bg-amber-100/90 dark:bg-stone-800 text-amber-900 dark:text-amber-300 font-bold text-[10px] sm:text-[11px] px-1.5 py-0.5 rounded-md border border-amber-200/80 dark:border-stone-700">
                  {variant}
                </span>
              </div>

              {/* 1-to-2 Line Description */}
              <p className="text-[11px] sm:text-xs text-stone-500 dark:text-stone-400 line-clamp-1 sm:line-clamp-2 leading-relaxed">
                {desc}
              </p>

              {/* Unit Price */}
              <div className="text-[11px] sm:text-xs text-amber-800/90 dark:text-amber-400 font-semibold">
                <span>{lang === "bn" ? "দর: " : "Unit Price: "}</span>
                <span className="font-mono font-bold text-stone-900 dark:text-stone-200">
                  {formatStorePrice(item.unitPrice, lang)}
                </span>
                <span className="text-[10px] text-stone-500"> / {formatStoreItemUnit(item, lang)}</span>
              </div>

              {/* Delete Button (Displayed above the quantity section) */}
              <div className="pt-0.5">
                <button
                  type="button"
                  onClick={() =>
                    dispatch(
                      removeFromCart({
                        productId: item.productId,
                        variantId: item.variantId,
                      })
                    )
                  }
                  aria-label={lang === "bn" ? `${item.productNameBn || item.productName} পণ্যটি কার্ট থেকে বাদ দিন` : `Remove ${item.productName} from cart`}
                  className="inline-flex items-center gap-1 py-0.5 px-2 text-rose-600 dark:text-rose-400 bg-rose-50/80 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/60 border border-rose-200/80 dark:border-rose-900/60 rounded-lg transition-colors cursor-pointer text-xs font-semibold"
                  title={lang === "bn" ? "পণ্যটি বাদ দিন" : "Remove item"}
                >
                  <Trash2 className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                  <span className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    {lang === "bn" ? "বাদ দিন" : "Remove"}
                  </span>
                </button>
              </div>

              {/* Interactive Quantity Stepper */}
              <div className="pt-0.5">
                <div className="inline-flex items-center gap-1 bg-stone-100 dark:bg-stone-800 rounded-xl p-1 border border-stone-300/80 dark:border-stone-700 shadow-inner">
                  <button
                    type="button"
                    onClick={() =>
                      dispatch(
                        decrementQuantity({
                          productId: item.productId,
                          variantId: item.variantId,
                        })
                      )
                    }
                    className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-white dark:bg-stone-700 hover:bg-stone-200/70 dark:hover:bg-stone-600 flex items-center justify-center text-stone-800 dark:text-stone-200 font-bold transition-colors shadow-2xs touch-manipulation cursor-pointer"
                    aria-label={lang === "bn" ? "পরিমাণ কমান" : "Decrease quantity"}
                  >
                    <Minus className="w-3.5 h-3.5 stroke-[3]" />
                  </button>

                  <div className="min-w-[28px] text-center font-mono font-bold text-xs sm:text-sm text-stone-900 dark:text-stone-100 flex items-center justify-center px-1">
                    <SlidingNumber value={item.quantity} isBengali={false} />
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      const newQty = item.quantity + 1;
                      dispatch(
                        incrementQuantity({
                          productId: item.productId,
                          variantId: item.variantId,
                        })
                      );
                      const addToCartEventId = trackAddToCart({
                        productId: item.productId,
                        productName: item.productName,
                        variantId: item.variantId,
                        variantName: item.variantName,
                        price: item.unitPrice,
                        quantity: newQty,
                        currency: "BDT",
                      });
                      const { fbp, fbc } = getClientFbpAndFbc();
                      sendCapiClientEvent("AddToCart", {
                        eventId: addToCartEventId,
                        productId: item.productId,
                        variantId: item.variantId,
                        productName: item.productName,
                        price: item.unitPrice,
                        quantity: newQty,
                        currency: "BDT",
                        url: typeof window !== "undefined" ? window.location.href : undefined,
                        fbp,
                        fbc,
                      });
                    }}
                    className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-white dark:bg-stone-700 hover:bg-stone-200/70 dark:hover:bg-stone-600 flex items-center justify-center text-stone-800 dark:text-stone-200 font-bold transition-colors shadow-2xs touch-manipulation cursor-pointer"
                    aria-label={lang === "bn" ? "পরিমাণ বাড়ান" : "Increase quantity"}
                  >
                    <Plus className="w-3.5 h-3.5 stroke-[3]" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      },
    }),

    // Column 2: Total Price with Live Calculation Subtitle
    columnHelper.display({
      id: "totalPrice",
      header: () => (
        <div className="text-right">
          {lang === "bn" ? "মোট মূল্য" : "Total Price"}
        </div>
      ),
      cell: (info) => {
        const item = info.row.original;
        const total = item.quantity * item.unitPrice;
        const formattedUnit = formatStorePrice(item.unitPrice, lang);
        const formattedQty = item.quantity;
        const wKg =
          typeof item.weightKg === "number" && item.weightKg > 0
            ? item.weightKg
            : typeof item.weightGrams === "number" && item.weightGrams > 0
            ? item.weightGrams / 1000
            : 1;
        const lineWeightKg = wKg * item.quantity;
        return (
          <div className="text-right py-2.5 pl-2">
            <span className="block font-mono text-sm sm:text-base font-bold text-amber-950 dark:text-amber-100 leading-tight">
              {formatStorePrice(total, lang)}
            </span>
            <span className="inline-block font-mono text-[10px] sm:text-[11px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-0.5 rounded border border-emerald-200 dark:border-emerald-800/40 mt-1 whitespace-nowrap">
              {lang === "bn" ? `মোট ${lineWeightKg.toLocaleString("bn-BD")} কেজি` : `Total ${lineWeightKg} kg`}
            </span>
            <span className="block font-mono text-[10px] sm:text-[11px] text-stone-500 dark:text-stone-400 whitespace-nowrap">
              ({formattedUnit} × {formattedQty})
            </span>
          </div>
        );
      },
    }),
  ],
  [lang, dispatch, columnHelper]
);

const table = useReactTable({
  data: displayCartItems,
  columns,
  getCoreRowModel: getCoreRowModel(),
});

// =========================================================================
// 2. TanStack Form Configuration for 1-Step Checkout
// =========================================================================
const validatePhone = (value: string) => {
  if (!isValidBdPhone(value)) {
    return lang === "bn"
      ? "সঠিক মোবাইল নম্বর দিন (উদা: 017XXXXXXXX, 1XXXXXXXXX বা +8801XXXXXXXXX)।"
      : "Enter a valid mobile number (e.g. 017XXXXXXXX, 1XXXXXXXXX, or +8801XXXXXXXXX).";
  }
  return undefined;
};

const focusFirstInvalidField = (formApi?: any) => {
  requestAnimationFrame(() => {
    // 1. Inspect known fields in visual DOM order
    const fieldNames = ["customerPhone", "customerName", "addressLine", "customerNote"];
    if (formApi?.getFieldMeta) {
      for (const name of fieldNames) {
        const meta = formApi.getFieldMeta(name);
        if (meta?.errors && meta.errors.length > 0) {
          const el = document.getElementById(name) || document.querySelector<HTMLElement>(`[name="${name}"]`);
          if (el) {
            el.focus();
            el.scrollIntoView({ behavior: "smooth", block: "center" });
            return;
          }
        }
      }
    }

    // 2. Query any input marked with aria-invalid="true"
    const invalidEl = document.querySelector<HTMLElement>('input[aria-invalid="true"], textarea[aria-invalid="true"]');
    if (invalidEl) {
      invalidEl.focus();
      invalidEl.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }

    // 3. Fallback: Phone is the primary mandatory field
    const phoneInput = document.getElementById("customerPhone") as HTMLInputElement | null;
    if (phoneInput && !isValidBdPhone(phoneInput.value)) {
      phoneInput.focus();
      phoneInput.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
  });
};

const form = useForm({
  defaultValues: {
    customerName: "",
    customerPhone: "",
    addressLine: "",
    customerNote: "",
  },
  onSubmitInvalid: ({ formApi }) => {
    focusFirstInvalidField(formApi);
  },
  onSubmit: async ({ value }) => {
    const phoneErr = validatePhone(value.customerPhone);
    if (phoneErr) {
      focusFirstInvalidField(form);
      return;
    }
    setSubmissionError(null);

    // Synchronously lock out background incomplete syncs & cancel any pending debounced sync
    beginOrderSubmitRef.current?.();

    const activeDraftSession = getOrCreateDraftSession();
    const activeDraftToken = activeDraftSession.draftToken || undefined;
    const activeOrderId = draftOrderIdRef.current || activeDraftSession.orderId || undefined;

    const purchaseEventId = generateEventId();
    const { fbp, fbc } = getClientFbpAndFbc();

    try {
      await createOrderMutation.mutateAsync({
        orderId: activeOrderId,
        draftToken: activeDraftToken,
        status: "pending",
        customerName: value.customerName?.trim() || "",
        customerPhone: parseBdPhone(value.customerPhone).local || value.customerPhone.trim(),
        deliveryZone,
        expectedShippingTotal: deliveryCharge,
        addressLine: value.addressLine?.trim() || undefined,
        customerNote: value.customerNote?.trim() || undefined,
        eventId: purchaseEventId,
        fbp: fbp || undefined,
        fbc: fbc || undefined,
        eventSourceUrl: typeof window !== "undefined" ? window.location.href : undefined,
        items: cartItems.map((item) => ({
          productId: item.productId,
          productName: item.productName,
          variantId: item.variantId,
          variantName: item.variantName,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
        })),
      });

      // Reset order form on successful submission
      form.reset();
      setDeliveryZone("inside_dhaka");
    } catch {
      endOrderSubmitRef.current?.();
      // Error handling is handled in createOrderMutation.onError
    }
  },
});

formResetRef.current = () => {
  form.reset();
};

const isOrderProcessing = createOrderMutation.isPending || isRedirecting;

const handleFieldBlur = (
  field: { handleBlur: () => void },
  e: React.FocusEvent<HTMLElement>
) => {
  field.handleBlur();
  const nextFocus = e.relatedTarget;
  if (nextFocus instanceof HTMLElement && nextFocus.closest('[data-checkout-submit="true"]')) {
    return;
  }
  if (!isOrderProcessing) triggerSyncNowRef.current?.();
};

return (
  <section
    id="checkout"
    data-section-index="checkout"
    className="h-[100vh] min-h-[100vh] max-h-[100vh] w-full snap-start snap-always shrink-0 flex flex-col pt-3.5 sm:pt-16 pb-16 sm:pb-8 px-3 sm:px-6 md:px-12 relative overflow-y-auto bg-[#faf8f5] dark:bg-[#141210] text-stone-900 dark:text-stone-100 select-none"
  >
    {/* Background Watcher for Incomplete Order Syncing (zero UI re-renders on keystrokes) */}
    <AutoSyncOrderWatcher
      form={form}
      deliveryZone={deliveryZone}
      cartItems={cartItems}
      enabled={mounted && !isOrderProcessing}
      isOrderProcessing={isOrderProcessing}
      draftOrderIdRef={draftOrderIdRef}
      clearDraftRef={clearDraftRef}
      cancelPendingSyncRef={cancelPendingSyncRef}
      beginOrderSubmitRef={beginOrderSubmitRef}
      endOrderSubmitRef={endOrderSubmitRef}
      triggerSyncNowRef={triggerSyncNowRef}
    />
    {/* Main Content Area */}
    <div className="relative z-10 w-full max-w-5xl mx-auto flex-1 my-2 sm:my-3">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-6 items-start">
        {/* Left Column (5 Cols): Either Selected Items Table OR Direct Phone Order Assistance */}
        {displayCartItems.length > 0 ? (
          <div className="lg:col-span-5 bg-white dark:bg-stone-900 rounded-2xl border border-stone-200/90 dark:border-stone-800 p-3.5 sm:p-5 shadow-xs flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between pb-2.5 mb-2.5 border-b border-stone-200 dark:border-stone-800">
                <div className="flex items-center gap-2">
                  <ShoppingBag className="w-5 h-5 text-amber-800 dark:text-amber-400" />
                  <h3 className="font-bold text-base sm:text-lg text-stone-900 dark:text-stone-100">
                    {lang === "bn" ? "নির্বাচিত পণ্যসমূহ" : "Selected Items"}
                  </h3>
                </div>
                <span className="text-xs sm:text-sm text-stone-500 dark:text-stone-400 font-medium">
                  {lang === "bn" ? `${displayCartItems.length} পদের গুড়` : `${displayCartItems.length} products`}
                </span>
              </div>

              {/* TanStack Table Element */}
              <div className="overflow-x-auto w-full">
                <table className="w-full text-left border-collapse">
                  <thead>
                    {table.getHeaderGroups().map((headerGroup) => (
                      <tr
                        key={headerGroup.id}
                        className="border-b border-stone-200 dark:border-stone-800 text-xs font-semibold text-stone-500 tracking-normal"
                      >
                        {headerGroup.headers.map((header) => (
                          <th key={header.id} className="pb-2 pr-2">
                            {header.isPlaceholder
                              ? null
                              : flexRender(header.column.columnDef.header, header.getContext())}
                          </th>
                        ))}
                      </tr>
                    ))}
                  </thead>
                  <tbody className="divide-y divide-stone-100 dark:divide-stone-800">
                    {table.getRowModel().rows.map((row) => (
                      <tr key={row.id} className="hover:bg-amber-50/50 dark:hover:bg-stone-800/40 transition-colors">
                        {row.getVisibleCells().map((cell) => (
                          <td key={cell.id} className="py-2.5 pr-2">
                            {flexRender(cell.column.columnDef.cell, cell.getContext())}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Price Breakdown & Grand Total Card */}
            <div className="mt-3 pt-3 border-t border-stone-200 dark:border-stone-800 space-y-2 text-xs sm:text-sm">
              <div className="flex items-center justify-between text-stone-600 dark:text-stone-400">
                <span className="font-semibold">{lang === "bn" ? "পণ্যের মোট মূল্য:" : "Items Subtotal:"}</span>
                <span className="font-mono font-bold text-stone-900 dark:text-stone-100 text-sm sm:text-base">
                  {formatStorePrice(displaySubtotal, lang)}
                </span>
              </div>

              <div className="flex items-center justify-between text-stone-600 dark:text-stone-400">
                <span className="font-semibold">{lang === "bn" ? "মোট পার্সেল ওজন:" : "Total Parcel Weight:"}</span>
                <span className="font-mono font-bold text-amber-900 dark:text-amber-200 text-sm sm:text-base">
                  {lang === "bn" ? `${displayTotalWeightKg.toLocaleString("bn-BD")} কেজি` : `${displayTotalWeightKg} kg`}
                </span>
              </div>

              <div className="flex items-center justify-between text-stone-600 dark:text-stone-400">
                <div className="flex items-center gap-1.5 font-semibold">
                  <Truck className="w-4 h-4 text-emerald-600" />
                  <span>
                    {lang === "bn" ? "ডেলিভারি চার্জ:" : "Delivery Charge:"} (
                    {deliveryZone === "inside_dhaka"
                      ? lang === "bn"
                        ? "ঢাকা"
                        : "Dhaka"
                      : lang === "bn"
                        ? "ঢাকার বাইরে"
                        : "Outside Dhaka"}
                    )
                  </span>
                </div>
                {isFreeDelivery ? (
                  <span className="font-medium text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded text-xs border border-emerald-200 dark:border-emerald-800">
                    {lang === "bn" ? "ফ্রি ডেলিভারি" : "Free Delivery"}
                  </span>
                ) : (
                  <span className="font-mono font-bold text-stone-900 dark:text-stone-100 text-sm sm:text-base tabular-nums">
                    {formatStorePrice(deliveryCharge, lang)}
                  </span>
                )}
              </div>

              <div className="flex items-center justify-between pt-2.5 border-t border-dashed border-stone-200 dark:border-stone-800 text-base sm:text-lg font-bold text-stone-900 dark:text-stone-100">
                <span>{lang === "bn" ? "সর্বমোট প্রদেয়:" : "Total Payable (COD):"}</span>
                <span className="font-mono text-base sm:text-xl text-amber-900 dark:text-amber-300 font-bold tabular-nums">
                  {formatStorePrice(grandTotal, lang)}
                </span>
              </div>
            </div>
          </div>
        ) : (
          /* When 0 products selected: Helpful direct order prompt */
          <div className="lg:col-span-5 bg-white/95 dark:bg-stone-900/95 backdrop-blur-md rounded-2xl border border-stone-200/90 dark:border-stone-800 p-4 sm:p-6 shadow-xs flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 pb-2.5 mb-3 border-b border-stone-200 dark:border-stone-800">
                <ShoppingBag className="w-5 h-5 text-amber-800 dark:text-amber-400" />
                <h3 className="font-bold text-base sm:text-lg text-stone-900 dark:text-stone-100">
                  {lang === "bn" ? "সরাসরি ফোন অর্ডার" : "Direct Phone Order"}
                </h3>
              </div>

              <div className="text-center py-2 sm:py-4 px-1">
                <div className="w-12 h-12 sm:w-14 sm:h-14 mx-auto rounded-xl bg-amber-50 dark:bg-stone-800 flex items-center justify-center text-amber-800 dark:text-amber-200 shadow-2xs mb-3 border border-amber-200/50 dark:border-stone-700">
                  <PhoneCall className="w-6 h-6 sm:w-7 sm:h-7" />
                </div>
                <h4 className="font-bold text-base sm:text-xl text-stone-900 dark:text-stone-100">
                  {lang === "bn" ? "কোনো পণ্য নির্বাচন করেননি?" : "No products selected yet?"}
                </h4>
                <p className="text-sm sm:text-base text-stone-700 dark:text-stone-300 mt-2 leading-relaxed font-medium">
                  {lang === "bn"
                    ? "কোনো সমস্যা নেই! শুধু আপনার মোবাইল নম্বর লিখে নিচের বাটনে চাপ দিন। আমাদের প্রতিনিধি সরাসরি ফোন করে আপনার পছন্দের গুড় ও পরিমাণ জেনে নিবেন।"
                    : "No problem! Just enter your mobile number and submit. Our team will call you to confirm your desired molasses and weight/quantity."}
                </p>

                <button
                  type="button"
                  onClick={onScrollToProducts}
                  aria-label={lang === "bn" ? "গুড় দেখতে উপরে যান" : "Browse our collection above"}
                  className="mt-4 inline-flex items-center gap-2 bg-amber-100 hover:bg-amber-200 dark:bg-stone-800 dark:hover:bg-stone-700 text-amber-900 dark:text-amber-100 font-bold text-xs sm:text-sm py-2.5 px-5 rounded-xl border border-amber-300/80 dark:border-stone-700 transition-all cursor-pointer touch-manipulation"
                >
                  <ShoppingBag className="w-4 h-4 text-amber-700 dark:text-amber-300" aria-hidden="true" />
                  <span>{lang === "bn" ? "গুড় দেখতে উপরে যান" : "Browse Our Collection"}</span>
                  <ArrowUp className="w-4 h-4 text-amber-700 dark:text-amber-300" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="mt-4 pt-3 border-t border-stone-200 dark:border-stone-800 space-y-2 text-xs sm:text-sm text-stone-700 dark:text-stone-300 font-medium">
              <div className="flex items-center justify-between">
                <span>{lang === "bn" ? "পণ্যের পরিমাণ:" : "Items Quantity:"}</span>
                <span className="font-bold text-amber-700 dark:text-amber-400">
                  {lang === "bn" ? "ফোনে কথা বলে ঠিক হবে" : "Decided over phone"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>{lang === "bn" ? "পেমেন্ট:" : "Payment:"}</span>
                <span className="font-bold text-emerald-600 dark:text-emerald-400">
                  {lang === "bn" ? "ক্যাশ অন ডেলিভারি (পণ্য পেয়ে টাকা)" : "Cash on Delivery"}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Right Column (7 Cols): Responsive TanStack Checkout Form */}
        <div
          id="order-form"
          className="lg:col-span-7 bg-white dark:bg-stone-900 rounded-2xl border border-stone-200/90 dark:border-stone-800 p-4 sm:p-5 shadow-xs scroll-mt-3 sm:scroll-mt-20"
        >
          <div className="flex items-center justify-between mb-4 pb-3 border-b border-stone-200 dark:border-stone-800">
            <div>
              <h3 className="font-bold text-lg sm:text-xl text-stone-900 dark:text-stone-100">
                {lang === "bn" ? "অর্ডার ফরম" : "Order Form"}
              </h3>
            </div>
          </div>

          {submissionSuccess && (
            <div className="mb-4 p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-100 text-sm font-bold flex items-center gap-3">
              <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <div className="flex-1">
                <p className="font-bold text-emerald-800 dark:text-emerald-300">
                  {lang === "bn" ? "অর্ডার গ্রহণ করা হয়েছে!" : "Order Confirmed!"}
                </p>
                <p className="text-xs sm:text-sm font-semibold text-emerald-700 dark:text-emerald-200 mt-0.5">
                  {submissionSuccess}
                </p>
              </div>
            </div>
          )}

          {submissionError && (
            <div className="mb-4 p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border-2 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-sm font-semibold flex items-center gap-2.5">
              <AlertCircle className="w-5 h-5 shrink-0 text-rose-600" />
              <span>{submissionError}</span>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              e.stopPropagation();
              form.handleSubmit().then(() => {
                if (!form.state.isValid) {
                  focusFirstInvalidField(form);
                }
              });
            }}
            className="space-y-4"
          >
            {/* Name & Mobile Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
              <form.Field name="customerName">
                {(field) => (
                  <div>
                    <label
                      htmlFor="customerName"
                      className="block text-sm sm:text-base font-bold text-stone-800 dark:text-stone-200 mb-1.5 flex items-center gap-1.5"
                    >
                      <User className="w-4 h-4 sm:w-5 sm:h-5 text-amber-700 dark:text-amber-400" />
                      <span>{lang === "bn" ? "আপনার নাম (ঐচ্ছিক)" : "Full Name (Optional)"}</span>
                    </label>
                    <input
                      id="customerName"
                      name="customerName"
                      type="text"
                      data-clarity-mask="true"
                      value={field.state.value}
                      onChange={(e) => {
                        const val = e.target.value;
                        field.handleChange(val);
                        if (val.trim().length > 0) {
                          triggerInitiateCheckout();
                        }
                      }}
                      onBlur={(e) => handleFieldBlur(field, e)}
                      placeholder={lang === "bn" ? "উদা: মোঃ আব্দুর রহিম (ঐচ্ছিক)" : "e.g. Md. Abdur Rahim (optional)"}
                      className="w-full bg-stone-50 dark:bg-stone-800 text-stone-900 dark:text-stone-100 text-sm sm:text-base font-medium rounded-xl border border-stone-300 dark:border-stone-700 px-3.5 sm:px-4 py-2.5 sm:py-3 focus:outline-none focus:ring-1 focus:ring-amber-800 focus:border-amber-800 transition-colors"
                    />
                    <FormFieldError field={field} />
                  </div>
                )}
              </form.Field>

              <form.Field
                name="customerPhone"
                validators={{
                  onChange: ({ value }) => validatePhone(value),
                  onBlur: ({ value }) => validatePhone(value),
                  onSubmit: ({ value }) => validatePhone(value),
                }}
              >
                {(field) => {
                  const hasError = Boolean(field.state.meta.errors && field.state.meta.errors.length > 0);
                  return (
                    <div>
                      <label
                        htmlFor="customerPhone"
                        className="block text-sm sm:text-base font-semibold text-stone-800 dark:text-stone-200 mb-1.5 flex items-center gap-1.5"
                      >
                        <Phone className="w-4 h-4 sm:w-5 sm:h-5 text-amber-700 dark:text-amber-400" />
                        <span>{lang === "bn" ? "মোবাইল নম্বর *" : "Mobile Number *"}</span>
                      </label>
                      <input
                        id="customerPhone"
                        name="customerPhone"
                        type="tel"
                        data-clarity-mask="true"
                        aria-invalid={hasError ? "true" : undefined}
                        value={field.state.value}
                        onChange={(e) => {
                          const val = e.target.value;
                          field.handleChange(val);
                          if (val.trim().length > 0) {
                            triggerInitiateCheckout(val);
                          }
                        }}
                        onBlur={(e) => handleFieldBlur(field, e)}
                        placeholder="01XXXXXXXXX / 1XXXXXXXXX"
                        className={`w-full bg-stone-50 dark:bg-stone-800 text-stone-900 dark:text-stone-100 font-mono text-base sm:text-lg font-bold rounded-xl border px-3.5 sm:px-4 py-2.5 sm:py-3 focus:outline-none focus:ring-1 transition-colors ${hasError
                            ? "border-rose-500 focus:border-rose-600 focus:ring-rose-400/40"
                            : "border-stone-300 dark:border-stone-700 focus:ring-amber-800 focus:border-amber-800"
                          }`}
                      />
                      <FormFieldError field={field} />
                    </div>
                  );
                }}
              </form.Field>
            </div>

            {/* Delivery Zone Selection Pills */}
            <div>
              <label className="block text-sm sm:text-base font-bold text-stone-800 dark:text-stone-200 mb-2 flex items-center gap-1.5">
                <Truck className="w-4 h-4 sm:w-5 sm:h-5 text-amber-700 dark:text-amber-400" />
                <span>{lang === "bn" ? "ডেলিভারি এলাকা" : "Delivery Area"}</span>
              </label>
              <div className="grid grid-cols-2 gap-2.5 sm:gap-3" role="radiogroup" aria-label={lang === "bn" ? "ডেলিভারি এলাকা" : "Delivery Area"}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={deliveryZone === "inside_dhaka"}
                  onClick={() => {
                    setDeliveryZone("inside_dhaka");
                    claritySetTag("delivery_zone", "inside_dhaka");
                  }}
                  className={`p-3 rounded-xl border text-left transition-colors touch-manipulation cursor-pointer flex flex-col justify-between ${deliveryZone === "inside_dhaka"
                    ? "border-emerald-700 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-950 dark:text-emerald-100 shadow-xs"
                    : "border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 text-stone-700 dark:text-stone-300 hover:bg-stone-100"
                    }`}
                >
                  <span className="font-semibold text-sm sm:text-base">
                    {lang === "bn" ? "ঢাকার ভিতরে" : "Inside Dhaka"}
                  </span>
                  <span className="text-xs sm:text-sm font-medium text-emerald-700 dark:text-emerald-400 mt-1 flex items-center gap-1">
                    {isFreeDelivery ? (
                      <span className="text-emerald-700 dark:text-emerald-300 font-semibold">
                        {lang === "bn" ? "চার্জ ফ্রি" : "Free"}
                      </span>
                    ) : (
                      lang === "bn"
                        ? `চার্জ ৳${deliveryConfigResolved.insideDhakaFee}`
                        : `Fee ৳${deliveryConfigResolved.insideDhakaFee}`
                    )}
                  </span>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={deliveryZone === "outside_dhaka"}
                  onClick={() => {
                    setDeliveryZone("outside_dhaka");
                    claritySetTag("delivery_zone", "outside_dhaka");
                  }}
                  className={`p-3 rounded-xl border text-left transition-colors touch-manipulation cursor-pointer flex flex-col justify-between ${deliveryZone === "outside_dhaka"
                    ? "border-emerald-700 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-950 dark:text-emerald-100 shadow-xs"
                    : "border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 text-stone-700 dark:text-stone-300 hover:bg-stone-100"
                    }`}
                >
                  <span className="font-semibold text-sm sm:text-base">
                    {lang === "bn" ? "ঢাকার বাইরে" : "Outside Dhaka"}
                  </span>
                  <span className="text-xs sm:text-sm font-medium text-emerald-700 dark:text-emerald-400 mt-1 flex items-center gap-1">
                    {isFreeDelivery ? (
                      <span className="text-emerald-700 dark:text-emerald-300 font-semibold">
                        {lang === "bn" ? "চার্জ ফ্রি" : "Free"}
                      </span>
                    ) : (
                      lang === "bn"
                        ? `চার্জ ৳${deliveryConfigResolved.outsideDhakaFee}`
                        : `Fee ৳${deliveryConfigResolved.outsideDhakaFee}`
                    )}
                  </span>
                </button>
              </div>
            </div>

            {/* Address Line */}
            <form.Field name="addressLine">
              {(field) => (
                <div>
                  <label
                    htmlFor="addressLine"
                    className="block text-sm sm:text-base font-bold text-stone-800 dark:text-stone-200 mb-1.5 flex items-center gap-1.5"
                  >
                    <MapPin className="w-4 h-4 sm:w-5 sm:h-5 text-amber-700 dark:text-amber-400" />
                    <span>{lang === "bn" ? "সম্পূর্ণ ডেলিভারি ঠিকানা (ঐচ্ছিক)" : "Full Delivery Address (Optional)"}</span>
                  </label>
                  <textarea
                    id="addressLine"
                    rows={2}
                    data-clarity-mask="true"
                    value={field.state.value}
                    onChange={(e) => {
                      const val = e.target.value;
                      field.handleChange(val);
                      if (val.trim().length > 0) {
                        triggerInitiateCheckout();
                      }
                    }}
                    onBlur={(e) => handleFieldBlur(field, e)}
                    placeholder={
                      lang === "bn"
                        ? "বাড়ি নং, রোড নং, এলাকা বা থানা ও জেলার নাম (ঐচ্ছিক)..."
                        : "House, Road, Area, Thana or District name (optional)..."
                    }
                    className="w-full bg-stone-50 dark:bg-stone-800 text-stone-900 dark:text-stone-100 text-sm sm:text-base font-normal rounded-xl border border-stone-300 dark:border-stone-700 px-3.5 sm:px-4 py-2.5 sm:py-3 focus:outline-none focus:ring-1 focus:ring-amber-800 focus:border-amber-800 transition-colors resize-none"
                  />
                  <FormFieldError field={field} />
                </div>
              )}
            </form.Field>

            {/* Customer Note (Optional) */}
            <form.Field name="customerNote">
              {(field) => (
                <div>
                  <label
                    htmlFor="customerNote"
                    className="block text-sm sm:text-base font-semibold text-stone-700 dark:text-stone-300 mb-1.5 flex items-center gap-1.5"
                  >
                    <FileText className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                    <span>{lang === "bn" ? "বিশেষ নির্দেশনা (ঐচ্ছিক)" : "Special Note (Optional)"}</span>
                  </label>
                  <input
                    id="customerNote"
                    type="text"
                    data-clarity-mask="true"
                    value={field.state.value}
                    onChange={(e) => {
                      const val = e.target.value;
                      field.handleChange(val);
                      if (val.trim().length > 0) {
                        triggerInitiateCheckout();
                      }
                    }}
                    onBlur={(e) => handleFieldBlur(field, e)}
                    placeholder={
                      lang === "bn" ? "উদা: জরুরি ডেলিভারি প্রয়োজন বা কল করার সুবিধাজনক সময়" : "e.g. Preferred delivery time"
                    }
                    className="w-full bg-stone-50 dark:bg-stone-800 text-stone-900 dark:text-stone-100 text-sm sm:text-base font-normal rounded-xl border border-stone-300 dark:border-stone-700 px-3.5 sm:px-4 py-2.5 focus:outline-none focus:ring-1 focus:ring-amber-800 focus:border-amber-800 transition-colors"
                  />
                </div>
              )}
            </form.Field>

            {/* Reassurance Banner */}
            <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300/80 dark:border-emerald-800 rounded-2xl p-3 flex items-center gap-2.5 text-xs sm:text-sm font-semibold text-emerald-900 dark:text-emerald-200">
              <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0" />
              <span>
                {lang === "bn"
                  ? "১০০% ক্যাশ অন ডেলিভারি: পার্সেল খুলে গুড় দেখে টাকা পরিশোধের নিশ্চয়তা।"
                  : "100% Cash on Delivery: Inspect your jaggery package before making payment."}
              </span>
            </div>

            {/* Submit Action Button */}
            <form.Subscribe
              selector={(state) => state.isSubmitting}
            >
              {(isSubmittingState) => {
                const isProcessing = isSubmitting || isSubmittingState || isRedirecting;
                return (
                  <button
                    type="submit"
                    data-checkout-submit="true"
                    disabled={isProcessing}
                    className="w-full bg-amber-800 hover:bg-amber-900 active:bg-amber-950 disabled:opacity-80 text-white font-semibold py-3.5 sm:py-4 px-6 rounded-xl shadow-sm border border-amber-900/10 transition-colors flex items-center justify-center gap-2 text-base sm:text-lg touch-manipulation cursor-pointer"
                  >
                    {isRedirecting ? (
                      <>
                        <Loader2 className="w-5 h-5 animate-spin" />
                        <span>
                          {lang === "bn"
                            ? "অর্ডার নিশ্চিত হয়েছে! পেজে নিয়ে যাওয়া হচ্ছে..."
                            : "Order Confirmed! Redirecting..."}
                        </span>
                      </>
                    ) : isProcessing ? (
                      <>
                        <Loader2 className="w-5 h-5 animate-spin" />
                        <span>{lang === "bn" ? "অর্ডার প্রসেস হচ্ছে..." : "Processing Order..."}</span>
                      </>
                    ) : (
                      <span className="flex items-center gap-2">
                        {displayCartItems.length > 0 ? (
                          <>
                            <span>
                              {lang === "bn"
                                ? `অর্ডার নিশ্চিত করুন (${formatStorePrice(grandTotal, lang)})`
                                : `Confirm Order (${formatStorePrice(grandTotal, lang)})`}
                            </span>
                            <ArrowRight className="w-5 h-5" />
                          </>
                        ) : (
                          <>
                            <span>
                              {lang === "bn"
                                ? "অর্ডার নিশ্চিত করুন (ক্যাশ অন ডেলিভারি)"
                                : "Confirm Order (Cash on Delivery)"}
                            </span>
                            <ArrowRight className="w-5 h-5" />
                          </>
                        )}
                      </span>
                    )}
                  </button>
                );
              }}
            </form.Subscribe>
          </form>
        </div>
      </div>
    </div>

    {/* Contact Form / Incomplete Form / Live Stock (Under same scrolling section) */}
    {children && (
      <div className="relative z-10 w-full max-w-5xl mx-auto my-3 sm:my-5">
        <div className="w-full max-w-3xl sm:max-w-4xl mx-auto px-4 mb-4 sm:mb-6">
          <div className="border-t border-dashed border-amber-300/80 dark:border-stone-800" />
        </div>
        {children}
      </div>
    )}

    {/* Footer Support Guarantee Note */}
    <div className="relative z-10 w-full text-center py-3 text-[11px] sm:text-xs text-amber-900 dark:text-amber-400 font-semibold flex items-center justify-center gap-1.5">
      <Leaf className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
      <span>
        {lang === "bn"
          ? "নিজেদের প্রস্তুত করা খাঁটি খেজুরের গুড় • কোনো কৃত্রিম চিনি বা কেমিক্যাল নেই"
          : "Pure Date Jaggery Made by Us • No Added Sugar or Chemicals"}
      </span>
    </div>
  </section>
);
}

