"use client";

import * as React from "react";
import Image from "next/image";
import { getSiteUrl } from "@/lib/site-url";
import { motion, AnimatePresence } from "motion/react";
import {
  X,
  ChevronLeft,
  ChevronRight,
  Copy,
  Check,
  Phone,
  PhoneCall,
  Mail,
  MapPin,
  Truck,
  MessageSquare,
  MessageCircle,
  ShieldCheck,
  PackageCheck,
  Bot,
  Edit,
  Trash2,
  Printer,
  CreditCard,
  RefreshCw,
  ArrowRight,
  AlertTriangle,
  Clock,
  Send,
  Plus,
  ExternalLink,
  Store,
  Globe,
  Share2,
  DollarSign,
  User,
  ShoppingBag,
  Package,
  RotateCcw,
  CheckCircle2,
  CircleDot,
  Flame,
  PauseCircle,
  PlayCircle,
  CalendarClock,
} from "lucide-react";
import { toast } from "sonner";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { useForm } from "@tanstack/react-form";
import {
  FormFieldItem,
  FormFieldLabel,
  FormFieldError,
} from "@/components/ui/tanstack-form";
import {
  orderNoteFormSchema,
  orderNoteTextSchema,
  validateWithZod,
} from "@/lib/validations/order";
import { cn, formatDate, formatDateTime, sortNotesNewestFirst } from "@/lib/utils";
import { useSiteSettings } from "@/hooks/use-site-settings";
import {
  bookSteadfastParcelAction,
  recreateSteadfastParcelAction,
} from "@/actions/steadfast";
import {
  isOrderReprintRequired,
  getOrderReprintDiff,
} from "@/lib/order-reprint";
import {
  formatSteadfastItemDescription,
  detectSteadfastPayloadDiff,
  buildSteadfastPayloadSnapshot,
  computeNextSteadfastInvoice,
} from "@/lib/steadfast";
import { SteadfastRecreateDialog } from "@/components/admin/steadfast-recreate-dialog";
import { OrderSmsDialog } from "@/components/admin/order-sms-dialog";
import { SteadfastDeliveryRecordBadge } from "@/components/admin/steadfast-delivery-record-badge";
import { formatPhoneDisplay } from "@/lib/admin-format";
import {
  isOrderDeliveredStatus,
  getOrderAdvancePaid,
  getOrderAmountPaidAfterDelivery,
  getOrderDueBalance,
} from "@/lib/order-payment-utils";
import { updateAdminOrderAction, updateOrderDispatchSettingsAction } from "@/actions/orders";
import { DispatchScheduleDialog } from "@/components/admin/orders/dispatch-schedule-dialog";
import {
  formatWeightKgDisplay,
  resolveOrderItemUnitWeightGrams,
  resolveOrderWeightKg,
} from "@/lib/order-weight";
import {
  formatSendingDateDisplay,
  getOrderDispatchHoldState,
} from "@/lib/order-dispatch";
import { useOrder } from "@/hooks/use-order";
import {
  getOtherOrderInsight,
  resolveOtherOrdersForDisplay,
  summarizeOtherOrders,
  type Order,
  type OrderItem,
  type OrderNote,
  type OrderEvent,
  type OrderNoteType,
  type CatalogProduct,
} from "@/types/order";

export interface OrderDetailsSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: Order | null;
  ordersList?: Order[];
  onSelectOrder?: (order: Order) => void;
  onEditOrder: (order: Order) => void;
  onUpdateStatus: (order: Order, status?: Order["status"]) => void;
  onQuickAdvanceStatus: (order: Order) => void;
  onRecordPayment: (order: Order) => void;
  onPrintInvoice: (orders: Order[]) => void;
  onDeleteOrder: (order: Order) => void;
  catalogProducts?: CatalogProduct[];
  onUpdateOrder?: (order: Order) => void;
  onAddNote: (orderId: string, note: OrderNote, currentOrder: Order) => Promise<void> | void;
  onEditNote: (note: OrderNote, orderId: string) => void;
  onDeleteNote: (noteId: string, orderId: string, noteText: string, noteType: OrderNoteType, order: Order) => void;
  onEditCustomerNote: (order: Order) => void;
  onClearCustomerNote: (order: Order) => void;
  isStatusPending?: boolean;
  isNotePending?: boolean;
}

const statusStyles: Record<string, string> = {
  incomplete_order: "bg-slate-100 text-slate-800 dark:bg-slate-800/60 dark:text-slate-300 border border-slate-300 dark:border-slate-700/60",
  pending: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 border border-amber-300 dark:border-amber-700/50",
  confirmed: "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300 border border-blue-300 dark:border-blue-700/50",
  processing: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300 border border-indigo-300 dark:border-indigo-700/50",
  shipped: "bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300 border border-purple-300 dark:border-purple-700/50",
  delivered: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700/50",
  partially_delivered: "bg-teal-100 text-teal-800 dark:bg-teal-900/40 dark:text-teal-300 border border-teal-300 dark:border-teal-700/50",
  cancelled: "bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300 border border-rose-300 dark:border-rose-700/50",
  returned: "bg-orange-100 text-orange-800 dark:bg-orange-950/40 dark:text-orange-300 border border-orange-300 dark:border-orange-700/50",
};

const pipelineSteps: { value: Order["status"]; label: string }[] = [
  { value: "incomplete_order", label: "Incomplete" },
  { value: "pending", label: "Pending" },
  { value: "confirmed", label: "Confirmed" },
  { value: "processing", label: "Processing" },
  { value: "shipped", label: "Shipped" },
  { value: "delivered", label: "Delivered" },
  { value: "partially_delivered", label: "Partially Deliv." },
];

function getNextStatusLabel(status: Order["status"]): string | null {
  switch (status) {
    case "incomplete_order":
      return "Submit as Pending";
    case "pending":
      return "Confirm Order";
    case "confirmed":
      return "Start Processing";
    case "processing":
      return "Dispatch / Ship";
    case "shipped":
      return "Mark Delivered";
    case "delivered":
      return "Mark Partially Delivered";
    default:
      return null;
  }
}

export function OrderDetailsSheet({
  open,
  onOpenChange,
  order: propOrder,
  ordersList = [],
  onSelectOrder,
  onEditOrder,
  onUpdateStatus,
  onQuickAdvanceStatus,
  onRecordPayment,
  onPrintInvoice,
  onDeleteOrder,
  catalogProducts = [],
  onUpdateOrder,
  onAddNote,
  onEditNote,
  onDeleteNote,
  onEditCustomerNote,
  onClearCustomerNote,
  isStatusPending = false,
  isNotePending = false,
}: OrderDetailsSheetProps) {
  // TanStack Query to get and cache the single order (only hydrate initialData for full DB orders)
  const { data: fetchedOrder } = useOrder(propOrder?.id, {
    enabled: open && Boolean(propOrder?.id),
    initialData: propOrder?.isFromDb ? propOrder : undefined,
    staleTime: 1000 * 15,
  });

  const order = fetchedOrder || propOrder;

  const { storeName, currencySymbol } = useSiteSettings();
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);
  const [noteFilterType, setNoteFilterType] = React.useState<string>("all");
  const [activeTab, setActiveTab] = React.useState<string>("notes");
  const [isBookingSteadfast, setIsBookingSteadfast] = React.useState(false);
  const [isRecreatingSteadfast, setIsRecreatingSteadfast] = React.useState(false);
  const [isRecreateModalOpen, setIsRecreateModalOpen] = React.useState(false);
  const [isSmsModalOpen, setIsSmsModalOpen] = React.useState(false);
  const [isScheduleDialogOpen, setIsScheduleDialogOpen] = React.useState(false);
  const [isUpdatingDispatch, setIsUpdatingDispatch] = React.useState(false);
  const [steadfastError, setSteadfastError] = React.useState<string | null>(null);

  // Check for other orders with the same customer phone with deduplication
  const otherOrdersForSheet = React.useMemo(() => {
    return resolveOtherOrdersForDisplay(order, ordersList);
  }, [order, ordersList]);

  const payloadSnapshot = React.useMemo(() => {
    if (!order) return null;
    return buildSteadfastPayloadSnapshot(order);
  }, [order]);

  const diffResult = React.useMemo(() => {
    if (!order || !payloadSnapshot || !order.courier_consignment_id) {
      return { hasDiff: false, diffItems: [], summary: "" };
    }
    return detectSteadfastPayloadDiff(payloadSnapshot, order.courier_payload_snapshot as any);
  }, [order, payloadSnapshot]);

  const nextRevisionInvoice = React.useMemo(() => {
    if (!order) return "";
    return computeNextSteadfastInvoice(order.id, order.courier_invoice);
  }, [order]);

  const handleConfirmRecreate = async () => {
    if (!order) return;
    setIsRecreatingSteadfast(true);
    setSteadfastError(null);
    try {
      const res = await recreateSteadfastParcelAction({
        orderId: order.id,
        updatedOrder: order,
      });

      if (res.success && res.order) {
        if (onUpdateOrder) {
          onUpdateOrder(res.order);
        }
        setIsRecreateModalOpen(false);
      } else {
        setSteadfastError(res.error || "Failed to recreate parcel in Steadfast Courier.");
      }
    } catch (err: any) {
      setSteadfastError(err.message || "Failed to connect to Steadfast Courier.");
    } finally {
      setIsRecreatingSteadfast(false);
    }
  };

  const handleBookSteadfast = async () => {
    if (!order) return;
    if (order.courier_consignment_id || order.courier_tracking_code) {
      setSteadfastError(`Order is already booked with courier (Consignment #${order.courier_consignment_id || "Assigned"}). Duplicate booking prevented.`);
      return;
    }
    setIsBookingSteadfast(true);
    setSteadfastError(null);
    try {
      const res = await bookSteadfastParcelAction(order);
      if (res.success && res.consignment) {
        const c = res.consignment;
        const updated = await updateAdminOrderAction({
          ...order,
          courier_name: "Steadfast Courier",
          courier_consignment_id: String(c.consignment_id),
          courier_tracking_code: c.tracking_code,
          courier_tracking_url: c.tracking_link,
          courier_invoice: c.invoice,
          courier_payload_snapshot: buildSteadfastPayloadSnapshot(order, undefined, c.invoice),
        });
        if (onUpdateOrder) {
          onUpdateOrder(updated);
        }
      } else {
        setSteadfastError(res.error || "Failed to book parcel with Steadfast");
      }
    } catch (err: any) {
      setSteadfastError(err.message || "Failed to connect to Steadfast");
    } finally {
      setIsBookingSteadfast(false);
    }
  };

  // Reset filter when opening or changing orders
  React.useEffect(() => {
    setNoteFilterType("all");
  }, [order?.id]);

  // Order Queue Switcher
  const currentIndex = React.useMemo(() => {
    if (!order || !ordersList?.length) return -1;
    return ordersList.findIndex((o) => o.id === order.id);
  }, [order, ordersList]);

  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex >= 0 && currentIndex < ordersList.length - 1;

  const handlePrevOrder = React.useCallback(() => {
    if (hasPrev && onSelectOrder) {
      onSelectOrder(ordersList[currentIndex - 1]);
    }
  }, [hasPrev, onSelectOrder, ordersList, currentIndex]);

  const handleNextOrder = React.useCallback(() => {
    if (hasNext && onSelectOrder) {
      onSelectOrder(ordersList[currentIndex + 1]);
    }
  }, [hasNext, onSelectOrder, ordersList, currentIndex]);

  // Keyboard navigation for queue (< and >)
  React.useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.isContentEditable
      ) {
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        handlePrevOrder();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        handleNextOrder();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, handlePrevOrder, handleNextOrder]);

  // Copy helper with feedback
  const handleCopy = (text: string, key: string) => {
    if (!text) return;
    try {
      navigator.clipboard?.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // ignore
    }
  };

  // WhatsApp launcher generator with order confirmation link
  const getWhatsAppUrl = (targetPhone?: string) => {
    const raw = targetPhone || order?.phone;
    if (!raw) return "#";
    let clean = raw.replace(/[^0-9+]/g, "");
    if (clean.startsWith("01")) {
      clean = "88" + clean;
    } else if (clean.startsWith("+88")) {
      clean = clean.replace("+", "");
    }
    const origin = typeof window !== "undefined" ? window.location.origin : getSiteUrl();
    const orderNum = order?.order_number || order?.id || "";
    const tokenParam = order?.public_token ? `?token=${order.public_token}` : "";
    const confirmationLink = `${origin}/order-confirmed/${orderNum}${tokenParam}`;

    const text = encodeURIComponent(
      `আসসালামু আলাইকুম ${order?.customer || "সম্মানিত গ্রাহক"}, ${storeName}-এ আপনার অর্ডার #${orderNum} গ্রহণ করা হয়েছে।\n\nআপনার অর্ডার ও ডেলিভারি বিবরণ দেখতে এই লিংকে প্রবেশ করুন:\n${confirmationLink}`
    );
    return `https://wa.me/${clean}?text=${text}`;
  };

  // Courier format copy
  const handleCopyCourierFormat = () => {
    if (!order) return;
    const recipientName = order.address?.recipient_name || order.recipient_name || order.customer || "Customer";
    const recipientPhone = order.address?.phone || order.shipping_phone || order.phone;
    const isDifferentRecipient = Boolean(
      (order.address?.phone && order.address.phone !== order.phone) ||
      (order.shipping_phone && order.shipping_phone !== order.phone) ||
      (order.address?.recipient_name && order.address.recipient_name !== order.customer) ||
      (order.recipient_name && order.recipient_name !== order.customer)
    );

    const addressParts = [
      order.address?.address_line,
      order.address?.district,
      order.address?.division,
    ]
      .filter(Boolean)
      .join(", ");

    const text = [
      `Recipient: ${recipientName}`,
      `Phone: ${recipientPhone}`,
      isDifferentRecipient ? `Ordered By: ${order.customer} (${order.phone})` : null,
      order.alternative_phone && order.alternative_phone !== recipientPhone ? `Alt Phone: ${order.alternative_phone}` : null,
      `Address: ${addressParts || "N/A"}`,
      order.courier_name ? `Courier: ${order.courier_name}` : null,
      order.customer_note ? `Note: ${order.customer_note}` : null,
    ]
      .filter(Boolean)
      .join("\n");

    handleCopy(text, "courier-format");
  };

  // Product thumbnail lookup helper
  const getProductThumbnail = (item: OrderItem) => {
    if (!catalogProducts?.length) return null;
    const match = catalogProducts.find(
      (p) =>
        (item.sku && p.sku === item.sku) ||
        (item.variant_id && p.variant_id === item.variant_id) ||
        p.product_name.toLowerCase() === item.product_name.toLowerCase()
    );
    return match?.image || null;
  };

  // Total unit count
  const totalUnits = React.useMemo(() => {
    if (!order?.items?.length) return 0;
    return order.items.reduce((sum, item) => sum + (item.quantity || 1), 0);
  }, [order?.items]);

  // TanStack Form for adding notes
  const noteForm = useForm({
    defaultValues: {
      text: "",
      type: "internal" as OrderNoteType,
    },
    onSubmit: async ({ value }) => {
      const validation = orderNoteFormSchema.safeParse(value);
      if (!validation.success || !order) return;

      const isCustomer = validation.data.type === "customer";
      const isSystem = validation.data.type === "system";
      const newNoteObj: OrderNote = {
        id: `note-${Date.now()}`,
        author: isCustomer
          ? order.customer
            ? `${order.customer} (Customer)`
            : "Customer"
          : isSystem
            ? "System"
            : "Admin Staff",
        text: validation.data.text.trim(),
        type: validation.data.type,
        created_at: new Date().toISOString(),
      };

      await onAddNote(order.id, newNoteObj, order);
      noteForm.reset();
    },
  });

  if (!order) return null;

  const nextStatusLabel = getNextStatusLabel(order.status);
  const isDelivered = isOrderDeliveredStatus(order.status, order.delivered_at);
  const advancePaid = getOrderAdvancePaid(order);
  const postDeliveryPaid = getOrderAmountPaidAfterDelivery(order);
  const dueAmount = getOrderDueBalance(order);
  const isCancelledOrReturned =
    order.status === "cancelled" || order.status === "returned";
  const isFinalizedForPause =
    isCancelledOrReturned ||
    order.status === "shipped" ||
    order.status === "delivered" ||
    order.status === "partially_delivered";
  const dispatchHold = getOrderDispatchHoldState(order);

  const handleToggleUrgentQuick = async () => {
    setIsUpdatingDispatch(true);
    try {
      const res = await updateOrderDispatchSettingsAction({
        orderId: order.id,
        isUrgent: !order.is_urgent,
      });
      if (res.success && res.order) {
        onUpdateOrder?.(res.order);
        toast.success(
          res.order.is_urgent
            ? `Order ${order.id} marked as URGENT`
            : `Order ${order.id} set to Normal priority`
        );
      } else {
        toast.error(res.error || "Failed to update priority");
      }
    } finally {
      setIsUpdatingDispatch(false);
    }
  };

  const handleSaveDispatchSchedule = async (values: {
    isPaused: boolean;
    sendingDate: string | null;
    pauseReason: string | null;
    isUrgent: boolean;
  }) => {
    setIsUpdatingDispatch(true);
    try {
      const res = await updateOrderDispatchSettingsAction({
        orderId: order.id,
        ...values,
      });
      if (res.success && res.order) {
        onUpdateOrder?.(res.order);
        setIsScheduleDialogOpen(false);
        toast.success(`Dispatch schedule & priority updated for ${order.id}`);
      } else {
        toast.error(res.error || "Failed to update dispatch schedule");
      }
    } finally {
      setIsUpdatingDispatch(false);
    }
  };

  // Channel icon and color
  const renderChannelBadge = () => {
    if (!order.channel) return null;
    switch (order.channel) {
      case "web":
        return (
          <Badge variant="outline" className="text-[11px] gap-1 font-mono uppercase bg-muted/40">
            <Globe className="h-3 w-3 text-blue-500" />
            Web
          </Badge>
        );
      case "whatsapp":
        return (
          <Badge variant="outline" className="text-[11px] gap-1 font-mono uppercase bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-300">
            <Share2 className="h-3 w-3" />
            WhatsApp
          </Badge>
        );
      case "phone":
        return (
          <Badge variant="outline" className="text-[11px] gap-1 font-mono uppercase bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-300">
            <Phone className="h-3 w-3" />
            Phone
          </Badge>
        );
      case "walk_in":
        return (
          <Badge variant="outline" className="text-[11px] gap-1 font-mono uppercase bg-purple-500/10 text-purple-700 dark:text-purple-400 border-purple-300">
            <Store className="h-3 w-3" />
            Walk-in
          </Badge>
        );
      default:
        return (
          <Badge variant="outline" className="text-[11px] gap-1 font-mono uppercase bg-muted/40">
            {order.channel}
          </Badge>
        );
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        showCloseButton={false}
        className="w-full max-w-none h-[100dvh] inset-0 data-[side=right]:inset-0 md:data-[side=right]:inset-y-0 md:data-[side=right]:right-0 md:data-[side=right]:left-auto md:w-[80vw] md:max-w-none md:h-full p-0 flex flex-col gap-0 overflow-hidden bg-background shadow-2xl border-0 md:border-l"
      >
        {/* ========================================================================= */}
        {/* 1. STICKY HEADER */}
        {/* ========================================================================= */}
        <div className="px-4 sm:px-5 py-3 md:py-3.5 border-b bg-card/60 backdrop-blur-md shrink-0">
          {/* Top Row: Order ID, copy, queue navigation and close button */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-mono text-base sm:text-lg font-bold text-amber-700 dark:text-amber-400 truncate">
                  {order.id}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy(order.id, "order-id")}
                  className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted/80 transition-colors"
                  title="Copy Order ID"
                >
                  {copiedKey === "order-id" ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>

              {/* Desktop/Tablet badges shown inline next to ID */}
              <div className="hidden md:flex items-center gap-2 flex-wrap">
                {renderChannelBadge()}
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize whitespace-nowrap ${statusStyles[order.status] || "bg-muted text-muted-foreground"
                    }`}
                >
                  {order.status.replace(/_/g, " ")}
                </span>
                {order.is_urgent && (
                  <Badge className="bg-rose-600 text-white text-[11px] font-bold px-2 py-0.5 gap-1">
                    <Flame className="h-3 w-3" />
                    URGENT
                  </Badge>
                )}
                {dispatchHold.held && (
                  <Badge
                    variant="outline"
                    className="bg-amber-500/15 text-amber-900 dark:text-amber-300 border-amber-400 text-[11px] font-semibold px-2 py-0.5 gap-1"
                  >
                    <PauseCircle className="h-3 w-3" />
                    {dispatchHold.label}
                  </Badge>
                )}
              </div>
            </div>

            {/* Right Header: Queue Switcher & Close */}
            <div className="flex items-center gap-1.5 shrink-0">
              {ordersList && ordersList.length > 1 && (
                <div className="flex items-center gap-0.5 sm:gap-1 bg-muted/50 rounded-lg p-0.5 border">
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7 rounded-md cursor-pointer"
                    disabled={!hasPrev}
                    onClick={handlePrevOrder}
                    title="Previous Order (Left Arrow)"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <span className="text-[11px] font-mono px-1 sm:px-1.5 text-muted-foreground select-none">
                    {currentIndex + 1} / {ordersList.length}
                  </span>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7 rounded-md cursor-pointer"
                    disabled={!hasNext}
                    onClick={handleNextOrder}
                    title="Next Order (Right Arrow)"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              )}

              <Button
                size="icon"
                variant="ghost"
                className="h-8 w-8 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/80 cursor-pointer"
                onClick={() => onOpenChange(false)}
                title="Close Panel (Esc)"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          </div>

          {/* Mobile Second Tier: Status & Channel Badges */}
          <div className="flex md:hidden items-center justify-between gap-2 pt-2.5 mt-2 border-t border-border/40">
            <div className="flex items-center gap-2 flex-wrap">
              {renderChannelBadge()}
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize whitespace-nowrap ${statusStyles[order.status] || "bg-muted text-muted-foreground"
                  }`}
              >
                {order.status.replace(/_/g, " ")}
              </span>
              {order.is_urgent && (
                <Badge className="bg-rose-600 text-white text-[10px] font-bold px-2 py-0.5 gap-1">
                  <Flame className="h-2.5 w-2.5" />
                  URGENT
                </Badge>
              )}
              {dispatchHold.held && (
                <Badge
                  variant="outline"
                  className="bg-amber-500/15 text-amber-900 dark:text-amber-300 border-amber-400 text-[10px] font-semibold px-2 py-0.5 gap-1"
                >
                  <PauseCircle className="h-2.5 w-2.5" />
                  {dispatchHold.label}
                </Badge>
              )}
            </div>
            {order.isFromDb && (
              <span className="text-emerald-700 dark:text-emerald-400 font-medium text-[11px] flex items-center gap-1 shrink-0">
                <CheckCircle2 className="h-3 w-3" />
                Synced
              </span>
            )}
          </div>
        </div>

        {/* Sub-header meta bar */}
        <div className="px-4 sm:px-5 py-2 bg-muted/20 border-b flex items-center justify-between text-[11px] text-muted-foreground flex-wrap gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="flex items-center gap-1 font-medium text-foreground/90">
              <Clock className="h-3 w-3 text-amber-600 shrink-0" />
              Placed: {formatDateTime(order.date)}
            </span>
            {order.sending_date && (
              <>
                <span>•</span>
                <span className="inline-flex items-center gap-1 font-semibold text-amber-800 dark:text-amber-300">
                  <CalendarClock className="h-3 w-3 shrink-0" />
                  Send Date: {formatSendingDateDisplay(order.sending_date)}
                </span>
              </>
            )}
            <span>•</span>
            <span>Currency: {order.currency}</span>
            {!isFinalizedForPause && (
              <>
                <span>•</span>
                <button
                  type="button"
                  disabled={isUpdatingDispatch}
                  onClick={handleToggleUrgentQuick}
                  className={cn(
                    "inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-semibold cursor-pointer transition-colors",
                    order.is_urgent
                      ? "bg-rose-600 text-white border-rose-700 hover:bg-rose-700"
                      : "bg-background hover:bg-rose-50 text-rose-700 border-rose-200 dark:text-rose-400 dark:border-rose-900"
                  )}
                >
                  <Flame className="h-3 w-3" />
                  {order.is_urgent ? "Urgent On" : "Mark Urgent"}
                </button>
                <button
                  type="button"
                  disabled={isUpdatingDispatch}
                  onClick={() => setIsScheduleDialogOpen(true)}
                  className={cn(
                    "inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-semibold cursor-pointer transition-colors",
                    dispatchHold.held
                      ? "bg-amber-600 text-white border-amber-700 hover:bg-amber-700"
                      : "bg-background hover:bg-muted text-foreground border-border"
                  )}
                >
                  <CalendarClock className="h-3 w-3" />
                  {dispatchHold.held ? "Paused / Edit Date" : "Pause / Set Send Date"}
                </button>
              </>
            )}
            {order.isFromDb && (
              <span className="hidden md:inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                <span>•</span>
                <CheckCircle2 className="h-3 w-3" />
                Synced
              </span>
            )}
          </div>

          {order.public_token && (
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  const trackingUrl = `${window.location.origin}/order-confirmed/${order.order_number || order.id}?token=${order.public_token}`;
                  handleCopy(trackingUrl, "tracking-url");
                }}
                className="inline-flex items-center gap-1 text-primary hover:underline font-medium cursor-pointer text-xs"
              >
                {copiedKey === "tracking-url" ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-600" />
                    <span>Confirmation Link Copied!</span>
                  </>
                ) : (
                  <>
                    <ExternalLink className="h-3 w-3" />
                    <span>Copy Confirmation Link</span>
                  </>
                )}
              </button>

              <a
                href={getWhatsAppUrl()}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 hover:underline font-medium text-xs"
                title="Send Confirmation Link via WhatsApp"
              >
                <MessageCircle className="h-3 w-3" />
                <span>Send WhatsApp Link</span>
              </a>
            </div>
          )}
        </div>

        {/* ========================================================================= */}
        {/* 2. SCROLLABLE BODY CONTENT */}
        {/* ========================================================================= */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-3.5 sm:py-4 space-y-4 sm:space-y-5">
          {/* Paused / Scheduled Dispatch Banner */}
          {dispatchHold.held && (
            <div className="rounded-xl border border-amber-400 dark:border-amber-800 bg-amber-500/10 p-3 text-xs text-amber-950 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2 shadow-xs">
              <div className="space-y-0.5">
                <p className="font-bold flex items-center gap-1.5 text-amber-900 dark:text-amber-200">
                  <PauseCircle className="h-4 w-4 text-amber-600 shrink-0" />
                  <span>{dispatchHold.label}</span>
                </p>
                {order.pause_reason && (
                  <p className="text-[11px] text-amber-800 dark:text-amber-300">
                    Reason: {order.pause_reason}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={isUpdatingDispatch}
                  onClick={() =>
                    handleSaveDispatchSchedule({
                      isPaused: false,
                      sendingDate: order.sending_date || null,
                      pauseReason: null,
                      isUrgent: Boolean(order.is_urgent),
                    })
                  }
                  className="h-7 text-xs bg-background border-amber-400 hover:bg-amber-100 cursor-pointer"
                >
                  <PlayCircle className="h-3.5 w-3.5 mr-1 text-emerald-600" />
                  Resume Now
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={isUpdatingDispatch}
                  onClick={() => setIsScheduleDialogOpen(true)}
                  className="h-7 text-xs bg-background border-amber-400 cursor-pointer"
                >
                  Edit Date
                </Button>
              </div>
            </div>
          )}

          {/* Outdated Shipping Label Warning Banner */}
          {isOrderReprintRequired(order) && (
            <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-500/10 p-3.5 text-xs text-amber-950 dark:text-amber-200 space-y-2.5 shadow-xs">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 font-bold text-amber-900 dark:text-amber-200">
                  <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                  <span>Shipping Label Outdated (Needs Reprint)</span>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs gap-1.5 border-amber-400 bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer shadow-xs"
                  onClick={() => onPrintInvoice([order])}
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>Reprint 58mm Label</span>
                </Button>
              </div>
              <p className="text-[11px] leading-relaxed text-amber-800 dark:text-amber-300">
                Courier details were edited after this order was printed at{" "}
                <span className="font-semibold">{formatDateTime(order.printed_at || "")}</span>.
                The physical thermal sticker / invoice must be reprinted to reflect the latest delivery instructions:
              </p>
              <div className="bg-white/80 dark:bg-black/20 rounded-md p-2 border border-amber-200 dark:border-amber-900/40 text-[11px] space-y-1">
                {getOrderReprintDiff(order).map((diff, idx) => (
                  <div key={idx} className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-bold text-amber-900 dark:text-amber-200">{diff.field}:</span>
                    <span className="text-muted-foreground line-through">{diff.old}</span>
                    <span className="text-amber-600">→</span>
                    <span className="font-semibold text-foreground">{diff.new}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Status Pipeline or Exception Banner */}
          {isCancelledOrReturned ? (
            <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2 text-rose-900 dark:text-rose-200 font-semibold text-sm">
                  {order.status === "cancelled" ? (
                    <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
                  ) : (
                    <RotateCcw className="h-4 w-4 text-orange-600 shrink-0" />
                  )}
                  <span>Order is {order.status === "cancelled" ? "Cancelled" : "Returned"}</span>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs border-rose-300 dark:border-rose-700 hover:bg-rose-100 dark:hover:bg-rose-900/50"
                  onClick={() => onUpdateStatus(order, "pending")}
                >
                  <RefreshCw className="h-3 w-3 mr-1 text-rose-600" />
                  Reactivate Order
                </Button>
              </div>
              {order.cancel_reason && (
                <div className="mt-2 text-xs text-rose-800 dark:text-rose-300 bg-rose-100/50 dark:bg-rose-900/30 p-2.5 rounded-lg">
                  <span className="font-semibold">Reason: </span>
                  {order.cancel_reason}
                </div>
              )}
            </div>
          ) : (
            <div className="p-3.5 rounded-xl bg-muted/40 border">
              <div className="flex items-center justify-between mb-2.5">
                <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                  <PackageCheck className="h-3.5 w-3.5 text-amber-600" />
                  Fulfillment Pipeline
                </span>
                <span className="text-[11px] text-muted-foreground">Click step to transition</span>
              </div>
              <div className="flex items-center justify-between text-xs overflow-x-auto gap-2 pb-1">
                {pipelineSteps.map((stepObj, idx) => {
                  const statusOrderList = pipelineSteps.map((s) => s.value);
                  const currentIdx = statusOrderList.indexOf(order.status);
                  const isDone = currentIdx >= idx && currentIdx !== -1;
                  const isCurrent = order.status === stepObj.value;

                  return (
                    <button
                      key={stepObj.value}
                      type="button"
                      onClick={() => onUpdateStatus(order, stepObj.value)}
                      className="flex flex-col items-center gap-1 flex-1 min-w-[55px] group hover:opacity-85 transition-all cursor-pointer"
                    >
                      <div
                        className={`h-7 w-7 rounded-full flex items-center justify-center font-bold text-xs transition-all ${isCurrent
                          ? "bg-amber-600 text-white ring-4 ring-amber-100 dark:ring-amber-950 scale-110 shadow-sm"
                          : isDone
                            ? "bg-emerald-600 text-white"
                            : "bg-muted text-muted-foreground border group-hover:border-amber-500"
                          }`}
                      >
                        {isDone ? <Check className="h-3.5 w-3.5" /> : idx + 1}
                      </div>
                      <span
                        className={`text-[10px] capitalize text-center leading-tight ${isCurrent
                          ? "font-bold text-amber-700 dark:text-amber-400"
                          : "text-muted-foreground"
                          }`}
                      >
                        {stepObj.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Customer & Shipping Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {/* Customer Details */}
            <Card className="rounded-xl border bg-card shadow-xs">
              <CardContent className="p-3.5 space-y-2 text-xs">
                <div className="flex items-center justify-between border-b pb-2">
                  <div className="flex items-center gap-2">
                    <Avatar className="h-7 w-7 rounded-lg">
                      <AvatarFallback className="rounded-lg bg-amber-500/10 text-amber-700 dark:text-amber-300 font-bold text-xs">
                        {(order.customer || "CU").slice(0, 2).toUpperCase()}
                      </AvatarFallback>
                    </Avatar>
                    <div>
                      <p className="font-semibold text-foreground text-sm leading-tight">
                        {order.customer || <span className="text-muted-foreground italic">Guest Customer</span>}
                      </p>
                      <span className="text-[10px] text-muted-foreground">Buyer Details</span>
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5 pt-0.5">
                  <div className="flex items-center justify-between text-muted-foreground">
                    <span className="flex items-center gap-1.5">
                      <Phone className="h-4 w-4 text-amber-600 shrink-0" />
                      <a href={`tel:${order.phone}`} className="hover:underline text-foreground font-mono text-base font-semibold tracking-wide">
                        {formatPhoneDisplay(order.phone)}
                      </a>
                    </span>
                    <div className="flex items-center gap-1">
                      <motion.button
                        whileHover={{ scale: 1.15 }}
                        whileTap={{ scale: 0.9 }}
                        type="button"
                        onClick={() => handleCopy(order.phone, "phone")}
                        className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer transition-colors"
                        title="Copy Phone"
                      >
                        <AnimatePresence mode="wait" initial={false}>
                          {copiedKey === "phone" ? (
                            <motion.span
                              key="check"
                              initial={{ scale: 0.4, opacity: 0, rotate: -20 }}
                              animate={{ scale: 1, opacity: 1, rotate: 0 }}
                              exit={{ scale: 0.4, opacity: 0 }}
                              transition={{ type: "spring", stiffness: 450, damping: 20 }}
                              className="inline-block text-emerald-600"
                            >
                              <Check className="h-3 w-3 stroke-[2.5]" />
                            </motion.span>
                          ) : (
                            <motion.span
                              key="copy"
                              initial={{ scale: 0.4, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              exit={{ scale: 0.4, opacity: 0 }}
                              transition={{ duration: 0.15 }}
                              className="inline-block"
                            >
                              <Copy className="h-3 w-3" />
                            </motion.span>
                          )}
                        </AnimatePresence>
                      </motion.button>
                      <a
                        href={getWhatsAppUrl()}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-1 rounded text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                        title="Chat on WhatsApp"
                      >
                        <Share2 className="h-3 w-3" />
                      </a>
                    </div>
                  </div>

                  {/* Steadfast Delivery Record below customer phone */}
                  {order.phone && (
                    <SteadfastDeliveryRecordBadge phone={order.phone} variant="expanded" />
                  )}

                  {/* Alternative Phone if present (exact same font, size & styling as primary phone) */}
                  {order.alternative_phone && (
                    <div className="pt-2 border-t border-dashed mt-2 space-y-1.5">
                      <div className="flex items-center justify-between text-muted-foreground">
                        <span className="flex items-center gap-1.5">
                          <Phone className="h-4 w-4 text-amber-600 shrink-0" />
                          <a href={`tel:${order.alternative_phone}`} className="hover:underline text-foreground font-mono text-base font-semibold tracking-wide">
                            {formatPhoneDisplay(order.alternative_phone)}
                          </a>
                          <span className="text-[11px] text-muted-foreground font-normal">(Alt)</span>
                        </span>
                        <div className="flex items-center gap-1">
                          <motion.button
                            whileHover={{ scale: 1.15 }}
                            whileTap={{ scale: 0.9 }}
                            type="button"
                            onClick={() => handleCopy(order.alternative_phone!, "alt_phone")}
                            className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer transition-colors"
                            title="Copy Alternative Phone"
                          >
                            <AnimatePresence mode="wait" initial={false}>
                              {copiedKey === "alt_phone" ? (
                                <motion.span
                                  key="check"
                                  initial={{ scale: 0.4, opacity: 0, rotate: -20 }}
                                  animate={{ scale: 1, opacity: 1, rotate: 0 }}
                                  exit={{ scale: 0.4, opacity: 0 }}
                                  transition={{ type: "spring", stiffness: 450, damping: 20 }}
                                  className="inline-block text-emerald-600"
                                >
                                  <Check className="h-3 w-3 stroke-[2.5]" />
                                </motion.span>
                              ) : (
                                <motion.span
                                  key="copy"
                                  initial={{ scale: 0.4, opacity: 0 }}
                                  animate={{ scale: 1, opacity: 1 }}
                                  exit={{ scale: 0.4, opacity: 0 }}
                                  transition={{ duration: 0.15 }}
                                  className="inline-block"
                                >
                                  <Copy className="h-3 w-3" />
                                </motion.span>
                              )}
                            </AnimatePresence>
                          </motion.button>
                          <a
                            href={getWhatsAppUrl(order.alternative_phone)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-1 rounded text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                            title="Chat on WhatsApp (Alternative Phone)"
                          >
                            <Share2 className="h-3 w-3" />
                          </a>
                        </div>
                      </div>
                      {/* Steadfast Delivery Record for alternative phone */}
                      <SteadfastDeliveryRecordBadge phone={order.alternative_phone} variant="expanded" />
                    </div>
                  )}

                  {order.email && (
                    <div className="flex items-center gap-1.5 text-muted-foreground">
                      <Mail className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                      <a href={`mailto:${order.email}`} className="hover:underline truncate">
                        {order.email}
                      </a>
                    </div>
                  )}

                  {/* Other orders for this customer phone */}
                  {otherOrdersForSheet.length > 0 && (() => {
                    const otherSummary = summarizeOtherOrders(otherOrdersForSheet);
                    return (
                      <div className="pt-2.5 border-t border-dashed mt-2.5 space-y-2">
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                              <PackageCheck className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                              <span>Previous Orders ({otherSummary.count})</span>
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {otherSummary.breakdown.map((item) => (
                              <span
                                key={item.status}
                                className={cn(
                                  "inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold",
                                  item.insight.badgeStyle
                                )}
                              >
                                <span className={cn("h-1.5 w-1.5 rounded-full shrink-0", item.insight.dotColor)} />
                                <span>
                                  {item.count} {item.insight.shortLabel}
                                </span>
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          {otherOrdersForSheet.map((other) => {
                            const insight = getOtherOrderInsight(other.status);
                            const totalVal = Number(other.grand_total) || 0;
                            return (
                              <button
                                key={other.uuid || other.id}
                                type="button"
                                onClick={() => onSelectOrder?.(other)}
                                className="w-full text-left p-2 rounded-lg border bg-background/70 hover:bg-muted/50 text-xs flex flex-col gap-1 hover:shadow-xs transition-all cursor-pointer group"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="flex items-center gap-1.5 min-w-0">
                                    <span className={cn("h-2 w-2 rounded-full shrink-0", insight.dotColor)} />
                                    <span className="font-mono font-bold text-foreground group-hover:text-amber-700 dark:group-hover:text-amber-400 truncate">
                                      {other.id}
                                    </span>
                                    <span
                                      className={cn(
                                        "inline-flex items-center px-1.5 py-0 rounded border text-[10px] font-semibold shrink-0",
                                        insight.badgeStyle
                                      )}
                                    >
                                      {insight.shortLabel}
                                    </span>
                                  </span>
                                  <ExternalLink className="h-3 w-3 text-muted-foreground opacity-40 group-hover:opacity-100 transition-opacity shrink-0" />
                                </div>
                                <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground pl-3.5">
                                  <span className="inline-flex items-center gap-1 truncate">
                                    <Clock className="h-3 w-3 shrink-0 opacity-70" />
                                    <span className="truncate">
                                      {other.date ? formatDateTime(other.date) : "Date unavailable"}
                                    </span>
                                  </span>
                                  {totalVal > 0 && (
                                    <span className="font-mono font-semibold text-foreground shrink-0">
                                      ৳ {totalVal.toLocaleString()}
                                    </span>
                                  )}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </CardContent>
            </Card>

            {/* Shipping Address */}
            <Card className="rounded-xl border bg-card shadow-xs">
              <CardContent className="p-3.5 space-y-2 text-xs">
                <div className="flex items-center justify-between border-b pb-2">
                  <div className="flex items-center gap-1.5 font-semibold text-sm text-foreground">
                    <MapPin className="h-4 w-4 text-amber-600 shrink-0" />
                    <span>Shipping Destination</span>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-[11px] text-primary hover:bg-primary/10 cursor-pointer"
                    onClick={handleCopyCourierFormat}
                    title="Copy name, phone & address formatted for courier"
                  >
                    {copiedKey === "courier-format" ? (
                      <>
                        <Check className="h-3 w-3 mr-1 text-emerald-600" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3 mr-1" />
                        Copy Courier Info
                      </>
                    )}
                  </Button>
                </div>

                {/* When order is shipped to a different recipient */}
                {(() => {
                  const isDiff = Boolean(
                    (order.address?.phone && order.address.phone !== order.phone) ||
                    (order.shipping_phone && order.shipping_phone !== order.phone) ||
                    (order.address?.recipient_name && order.address.recipient_name !== order.customer) ||
                    (order.recipient_name && order.recipient_name !== order.customer)
                  );
                  if (!isDiff) return null;

                  const shipRecipient = order.address?.recipient_name || order.recipient_name || "Recipient";
                  const shipPhone = order.address?.phone || order.shipping_phone;

                  return (
                    <div className="p-2.5 rounded-lg bg-amber-500/5 border border-amber-500/20 space-y-1.5 mb-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-400 uppercase tracking-wider flex items-center gap-1">
                          <User className="h-3 w-3" />
                          Delivery Recipient (Ordered for someone else)
                        </span>
                      </div>
                      <div className="pt-0.5">
                        <p className="font-semibold text-foreground text-sm">
                          {shipRecipient}
                        </p>
                      </div>
                      {shipPhone && (
                        <div className="space-y-1.5 pt-1 border-t border-amber-500/10">
                          <div className="flex items-center justify-between text-muted-foreground">
                            <span className="flex items-center gap-1.5">
                              <Phone className="h-4 w-4 text-amber-600 shrink-0" />
                              <a href={`tel:${shipPhone}`} className="hover:underline text-foreground font-mono text-base font-semibold tracking-wide">
                                {formatPhoneDisplay(shipPhone)}
                              </a>
                              <span className="text-[10px] text-muted-foreground font-normal">(Shipping)</span>
                            </span>
                            <div className="flex items-center gap-1">
                              <motion.button
                                whileHover={{ scale: 1.15 }}
                                whileTap={{ scale: 0.9 }}
                                type="button"
                                onClick={() => handleCopy(shipPhone, "ship_phone")}
                                className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer transition-colors"
                                title="Copy Shipping Phone"
                              >
                                <AnimatePresence mode="wait" initial={false}>
                                  {copiedKey === "ship_phone" ? (
                                    <motion.span
                                      key="check"
                                      initial={{ scale: 0.4, opacity: 0, rotate: -20 }}
                                      animate={{ scale: 1, opacity: 1, rotate: 0 }}
                                      exit={{ scale: 0.4, opacity: 0 }}
                                      transition={{ type: "spring", stiffness: 450, damping: 20 }}
                                      className="inline-block text-emerald-600"
                                    >
                                      <Check className="h-3 w-3 stroke-[2.5]" />
                                    </motion.span>
                                  ) : (
                                    <motion.span
                                      key="copy"
                                      initial={{ scale: 0.4, opacity: 0 }}
                                      animate={{ scale: 1, opacity: 1 }}
                                      exit={{ scale: 0.4, opacity: 0 }}
                                      transition={{ duration: 0.15 }}
                                      className="inline-block"
                                    >
                                      <Copy className="h-3 w-3" />
                                    </motion.span>
                                  )}
                                </AnimatePresence>
                              </motion.button>
                              <a
                                href={getWhatsAppUrl(shipPhone)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-1 rounded text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                                title="Chat on WhatsApp (Shipping Phone)"
                              >
                                <Share2 className="h-3 w-3" />
                              </a>
                            </div>
                          </div>
                          <SteadfastDeliveryRecordBadge phone={shipPhone} variant="expanded" />
                        </div>
                      )}
                    </div>
                  );
                })()}

                <div className="space-y-1">
                  <p className="font-medium text-foreground">
                    {[
                      [order.address?.district, order.address?.division].filter(Boolean).join(", "),
                      order.address?.postal_code ? `Zip: ${order.address.postal_code}` : null,
                    ]
                      .filter(Boolean)
                      .join(" • ") || (
                      <span className="text-muted-foreground italic font-normal">District / Division not specified</span>
                    )}
                  </p>
                  {order.address?.address_line && (
                    <p className="text-muted-foreground leading-relaxed">
                      {order.address.address_line}
                    </p>
                  )}
                </div>

                {order.courier_name && (
                  <div className="pt-2 space-y-2 border-t border-border/50 text-[11px]">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <Truck className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                        <span className="text-muted-foreground">Courier:</span>
                        <Badge variant="outline" className="font-semibold text-amber-800 dark:text-amber-300 border-amber-300 bg-amber-500/10">
                          {order.courier_name}
                        </Badge>
                      </div>

                      {order.courier_tracking_url && (
                        <a
                          href={order.courier_tracking_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                        >
                          Live Tracking
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>

                    {order.courier_name.toLowerCase().includes("steadfast") && (
                      <div className="p-2 rounded-md bg-amber-500/5 border border-amber-500/20 text-[11px] space-y-1">
                        <div className="flex items-center justify-between text-muted-foreground">
                          <span className="font-medium text-foreground flex items-center gap-1">
                            <Package className="h-3 w-3 text-amber-600 shrink-0" />
                            Parcel Description (Steadfast):
                          </span>
                          <span className="text-[10px] font-mono text-muted-foreground">
                            {formatSteadfastItemDescription(order.items).length}/255 chars
                          </span>
                        </div>
                        <p className="text-foreground/90 font-medium leading-relaxed font-mono text-[10.5px]">
                          {formatSteadfastItemDescription(order.items) || "No product items"}
                        </p>
                      </div>
                    )}

                    {order.courier_consignment_id && (
                      <div className="p-2 rounded-md bg-muted/40 border border-border/60 space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="text-muted-foreground">Consignment ID:</span>
                          <div className="flex items-center gap-1 font-mono font-medium text-foreground">
                            <span>#{order.courier_consignment_id}</span>
                            <button
                              type="button"
                              onClick={() => handleCopy(order.courier_consignment_id!, "consignment-id")}
                              className="text-muted-foreground hover:text-foreground p-0.5"
                              title="Copy Consignment ID"
                            >
                              {copiedKey === "consignment-id" ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                            </button>
                          </div>
                        </div>

                        {order.courier_tracking_code && (
                          <div className="flex items-center justify-between">
                            <span className="text-muted-foreground">Tracking Code:</span>
                            <div className="flex items-center gap-1 font-mono font-medium text-foreground">
                              <span>{order.courier_tracking_code}</span>
                              <button
                                type="button"
                                onClick={() => handleCopy(order.courier_tracking_code!, "tracking-code")}
                                className="text-muted-foreground hover:text-foreground p-0.5"
                                title="Copy Tracking Code"
                              >
                                {copiedKey === "tracking-code" ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {steadfastError && (
                      <div className="p-2 rounded-md bg-destructive/10 text-destructive text-[11px] leading-tight">
                        {steadfastError}
                      </div>
                    )}

                    {(order.courier_consignment_id || order.courier_tracking_code) ? (
                      <div className="space-y-2 pt-1">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded font-medium">
                            <CheckCircle2 className="h-3 w-3" />
                            <span>Booked with Courier</span>
                          </div>
                          {order.courier_invoice && (
                            <span className="text-[10px] font-mono text-muted-foreground bg-muted/60 px-1.5 py-0.5 rounded">
                              Inv: {order.courier_invoice}
                            </span>
                          )}
                        </div>

                        {diffResult.hasDiff && (
                          <div className="p-2 rounded-md bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-900 dark:text-amber-200 space-y-1">
                            <div className="flex items-center gap-1.5 font-semibold">
                              <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                              <span>Courier Info Out of Sync</span>
                            </div>
                            <p className="text-[10px] text-amber-800/80 dark:text-amber-300/80 leading-snug">
                              {diffResult.summary}
                            </p>
                          </div>
                        )}

                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isRecreatingSteadfast}
                          onClick={() => setIsRecreateModalOpen(true)}
                          className={`w-full h-7 text-xs font-medium border ${diffResult.hasDiff
                              ? "bg-amber-500/15 text-amber-900 dark:text-amber-200 border-amber-400 hover:bg-amber-500/25"
                              : "border-border/70 hover:bg-muted text-muted-foreground"
                            }`}
                        >
                          <RefreshCw className={`h-3 w-3 mr-1.5 ${isRecreatingSteadfast ? "animate-spin" : ""}`} />
                          {diffResult.hasDiff
                            ? `Recreate in Steadfast (${diffResult.diffItems.length} changes)`
                            : "Recreate Parcel with Steadfast"}
                        </Button>
                      </div>
                    ) : order.courier_name.toLowerCase().includes("steadfast") ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isBookingSteadfast}
                        onClick={handleBookSteadfast}
                        className="w-full h-7 text-xs bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-300 hover:bg-amber-500/20 font-medium"
                      >
                        <Truck className={`h-3 w-3 mr-1.5 ${isBookingSteadfast ? "animate-spin" : ""}`} />
                        {isBookingSteadfast ? "Booking with Steadfast..." : "Book with Steadfast Courier"}
                      </Button>
                    ) : null}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Split Two-Column Layout */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left Column: Products & Financials (7 cols) */}
            <div className="lg:col-span-7 space-y-5">
              {/* Ordered Products Table */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                    <ShoppingBag className="h-4 w-4 text-amber-600 shrink-0" />
                    Ordered Products ({order.items?.length || 0} items • {totalUnits} units)
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6 text-[11px] px-2"
                    onClick={() => {
                      onOpenChange(false);
                      onEditOrder(order);
                    }}
                  >
                    <Edit className="h-3 w-3 mr-1" />
                    Modify Items
                  </Button>
                </div>

                {!order.items || order.items.length === 0 ? (
                  <div className="p-6 rounded-xl border border-dashed text-center space-y-2 bg-muted/20">
                    <PackageCheck className="h-7 w-7 text-muted-foreground/40 mx-auto" />
                    <p className="text-xs text-muted-foreground">No products added to this order yet.</p>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-xs h-7"
                      onClick={() => {
                        onOpenChange(false);
                        onEditOrder(order);
                      }}
                    >
                      <Plus className="h-3 w-3 mr-1" />
                      Add Products
                    </Button>
                  </div>
                ) : (
                  <div className="rounded-xl border overflow-x-auto bg-card">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-muted/40 text-xs font-semibold">
                          <TableHead className="py-2.5">Item</TableHead>
                          <TableHead className="text-right py-2.5">Price</TableHead>
                          <TableHead className="text-center py-2.5">Qty</TableHead>
                          <TableHead className="text-right py-2.5">Total</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {order.items.map((item) => {
                          const thumbnail = getProductThumbnail(item);
                          const unitGrams = resolveOrderItemUnitWeightGrams(item);
                          const lineWeightKg =
                            unitGrams > 0
                              ? Math.round(((unitGrams * item.quantity) / 1000) * 1000) / 1000
                              : 0;
                          return (
                            <TableRow key={item.id} className="text-xs sm:text-sm hover:bg-muted/30">
                              <TableCell className="py-2.5">
                                <div className="flex items-center gap-2.5">
                                  <div className="h-9 w-9 rounded-lg border bg-muted/30 shrink-0 overflow-hidden relative flex items-center justify-center">
                                    {thumbnail ? (
                                      <Image
                                        src={thumbnail}
                                        alt={item.product_name}
                                        fill
                                        sizes="36px"
                                        className="object-cover"
                                      />
                                    ) : (
                                      <ShoppingBag className="h-4 w-4 text-muted-foreground/50" />
                                    )}
                                  </div>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5">
                                      <p className="font-medium text-foreground text-sm leading-snug truncate">
                                        {item.product_name}
                                      </p>
                                      {item.is_combo && (
                                        <Badge
                                          variant="outline"
                                          className="text-[10px] font-semibold bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30 shrink-0"
                                        >
                                          Combo Package
                                        </Badge>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-1.5 mt-0.5 text-xs text-muted-foreground">
                                      {item.variant_name && (
                                        <span>{item.variant_name}</span>
                                      )}
                                      {lineWeightKg > 0 ? (
                                        <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                          • {formatWeightKgDisplay(lineWeightKg)}
                                        </span>
                                      ) : null}
                                      {item.variant_name && item.sku && <span>•</span>}
                                      {item.sku && (
                                        <button
                                          type="button"
                                          onClick={() => handleCopy(item.sku, `sku-${item.id}`)}
                                          className="font-mono text-xs hover:text-foreground flex items-center gap-1"
                                          title="Click to copy SKU"
                                        >
                                          {item.sku}
                                          {copiedKey === `sku-${item.id}` && (
                                            <Check className="h-2.5 w-2.5 text-emerald-600" />
                                          )}
                                        </button>
                                      )}
                                    </div>
                                    {item.is_combo && Array.isArray(item.combo_components) && item.combo_components.length > 0 && (
                                      <div className="mt-2 pl-3 border-l-2 border-amber-400/60 dark:border-amber-600/40 space-y-1">
                                        <p className="text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-400">
                                          Package Breakdown ({item.combo_components.length} items):
                                        </p>
                                        <div className="space-y-1 text-xs text-stone-600 dark:text-stone-300">
                                          {item.combo_components.map((comp, cIdx) => (
                                            <div key={cIdx} className="flex items-center gap-1.5 font-medium">
                                              <span className="font-mono text-amber-700 dark:text-amber-400 font-bold">
                                                {comp.quantity * item.quantity}x
                                              </span>
                                              <span>{comp.product_name}</span>
                                              {comp.variant_name && (
                                                <span className="text-[11px] text-muted-foreground">({comp.variant_name})</span>
                                              )}
                                              {comp.sku && (
                                                <span className="text-[10px] font-mono text-muted-foreground/80">• {comp.sku}</span>
                                              )}
                                            </div>
                                          ))}
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </TableCell>
                              <TableCell className="text-right font-mono py-2.5 text-xs sm:text-sm text-muted-foreground">
                                ৳ {item.unit_price.toLocaleString()}
                              </TableCell>
                              <TableCell className="text-center font-mono font-semibold py-2.5">
                                <Badge variant="secondary" className="px-2 py-0.5 text-xs sm:text-sm font-mono">
                                  {item.quantity}
                                </Badge>
                              </TableCell>
                              <TableCell className="text-right font-mono font-semibold py-2.5 text-xs sm:text-sm text-foreground">
                                ৳ {item.line_total.toLocaleString()}
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </div>

              {/* Financial Breakdown Receipt */}
              <div className="p-4 rounded-xl bg-card border shadow-xs space-y-2.5 text-xs">
                <div className="flex items-center justify-between border-b pb-2">
                  <span className="font-semibold text-foreground text-xs flex items-center gap-1.5">
                    <DollarSign className="h-3.5 w-3.5 text-amber-600" />
                    Financial Breakdown
                  </span>
                  <Badge variant="outline" className="text-[11px] capitalize font-semibold border-amber-300 bg-amber-500/10 text-amber-800 dark:text-amber-300">
                    {order.method.replace(/_/g, " ").toUpperCase()}
                  </Badge>
                </div>

                <div className="space-y-1.5 text-muted-foreground pt-0.5">
                  <div className="flex justify-between">
                    <span>Subtotal</span>
                    <span className="font-mono text-foreground">৳ {order.subtotal.toLocaleString()}</span>
                  </div>
                  {order.discount_total > 0 && (
                    <div className="flex justify-between text-emerald-600 dark:text-emerald-400 font-medium">
                      <span>Discount</span>
                      <span className="font-mono">- ৳ {order.discount_total.toLocaleString()}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span>Shipping Fee</span>
                    {order.shipping_total === null || order.shipping_total === undefined ? (
                      <span className="text-muted-foreground italic">Not set</span>
                    ) : (
                      <span className="font-mono text-foreground">৳ {order.shipping_total.toLocaleString()}</span>
                    )}
                  </div>
                  <div className="flex justify-between items-center text-foreground font-semibold">
                    <span>Total Weight (Parcel)</span>
                    <Badge variant="outline" className="font-mono text-xs bg-amber-500/10 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-700">
                      {formatWeightKgDisplay(resolveOrderWeightKg(order))}
                    </Badge>
                  </div>
                </div>

                <div className="flex justify-between font-bold text-sm pt-2 border-t text-foreground">
                  <span>Grand Total</span>
                  <span className="font-mono text-amber-700 dark:text-amber-400">
                    ৳ {order.grand_total.toLocaleString()}
                  </span>
                </div>

                {/* Paid vs Due Status Box */}
                <div className="pt-2 border-t border-dashed space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Payment Status:</span>
                    <Badge
                      variant="outline"
                      className={`capitalize font-semibold text-xs ${order.payment === "paid"
                        ? "bg-emerald-50 text-emerald-700 border-emerald-300 dark:bg-emerald-950/40 dark:text-emerald-400"
                        : order.payment === "partially_paid"
                          ? "bg-amber-50 text-amber-700 border-amber-300 dark:bg-amber-950/40 dark:text-amber-400"
                          : "bg-rose-50 text-rose-700 border-rose-300 dark:bg-rose-950/40 dark:text-rose-400"
                        }`}
                    >
                      {order.payment.replace(/_/g, " ")}
                    </Badge>
                  </div>

                  {(advancePaid > 0 || !isDelivered) && (
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground">Advance Paid:</span>
                      <span className="font-mono font-semibold text-amber-700 dark:text-amber-400">
                        ৳ {advancePaid.toLocaleString()}
                      </span>
                    </div>
                  )}

                  <div className="flex justify-between text-xs">
                    <span className="text-muted-foreground">Total Paid (After Delivery):</span>
                    <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                      ৳ {postDeliveryPaid.toLocaleString()}
                    </span>
                  </div>

                  {dueAmount > 0 && (
                    <div className="flex justify-between text-xs font-bold text-rose-600 dark:text-rose-400 p-2 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50">
                      <span>{isDelivered ? "Remaining Balance Due:" : "Remaining COD Payable:"}</span>
                      <span className="font-mono">৳ {dueAmount.toLocaleString()}</span>
                    </div>
                  )}

                  <Button
                    size="sm"
                    variant="outline"
                    className="w-full mt-1 text-xs font-medium border-emerald-600/30 hover:bg-emerald-500/10 hover:text-emerald-700 dark:hover:text-emerald-300 cursor-pointer"
                    onClick={() => onRecordPayment(order)}
                  >
                    <CreditCard className="h-3.5 w-3.5 mr-1.5 text-emerald-600" />
                    Record / Update Payment
                  </Button>
                </div>
              </div>
            </div>

            {/* Right Column: Tabbed Notes & Activity (5 cols) */}
            <div className="lg:col-span-5 space-y-3">
              <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
                <TabsList className="w-full grid grid-cols-2 p-1 bg-muted/60 rounded-xl">
                  <TabsTrigger value="notes" className="text-xs py-1.5 rounded-lg">
                    <MessageSquare className="h-3.5 w-3.5 mr-1" />
                    Notes ({(order.notes || []).length + (order.customer_note ? 1 : 0)})
                  </TabsTrigger>
                  <TabsTrigger value="activity" className="text-xs py-1.5 rounded-lg">
                    <Clock className="h-3.5 w-3.5 mr-1" />
                    Activity ({(order.events || []).length})
                  </TabsTrigger>
                </TabsList>

                {/* TAB 1: NOTES & MEMOS */}
                <TabsContent value="notes" className="space-y-3 mt-3">
                  {/* Inline Note Composer */}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      noteForm.handleSubmit();
                    }}
                    className="p-3 rounded-xl border bg-card shadow-xs space-y-2.5"
                  >
                    <noteForm.Field
                      name="text"
                      validators={{
                        onChange: validateWithZod(orderNoteTextSchema),
                      }}
                    >
                      {(field) => (
                        <FormFieldItem>
                          <FormFieldLabel htmlFor="sheet_note_text" className="text-xs font-semibold">
                            Add Note / Memo
                          </FormFieldLabel>
                          <noteForm.Subscribe selector={(state) => state.values.type}>
                            {(noteType) => (
                              <Textarea
                                id="sheet_note_text"
                                value={field.state.value}
                                onChange={(e) => field.handleChange(e.target.value)}
                                onBlur={field.handleBlur}
                                placeholder={
                                  noteType === "customer"
                                    ? "Customer note for seller (saves to orders.customer_note)..."
                                    : noteType === "delivery"
                                      ? "Delivery instructions for rider (saves to notes table)..."
                                      : noteType === "packaging"
                                        ? "Packaging checklist notes for packing..."
                                        : noteType === "system"
                                          ? "System automated event / trigger note..."
                                          : "Internal staff update note..."
                                }
                                rows={2}
                                className="text-xs bg-background resize-none"
                              />
                            )}
                          </noteForm.Subscribe>
                          <FormFieldError errors={field.state.meta.errors} />
                        </FormFieldItem>
                      )}
                    </noteForm.Field>

                    <div className="flex items-center justify-between gap-2">
                      <noteForm.Field name="type">
                        {(field) => (
                          <div className="flex items-center gap-1.5">
                            {field.state.value === "internal" ? (
                              <ShieldCheck className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                            ) : field.state.value === "customer" ? (
                              <MessageSquare className="h-3.5 w-3.5 text-blue-600 shrink-0" />
                            ) : field.state.value === "delivery" ? (
                              <Truck className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
                            ) : field.state.value === "system" ? (
                              <Bot className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                            ) : (
                              <PackageCheck className="h-3.5 w-3.5 text-purple-600 shrink-0" />
                            )}
                            <Select
                              value={field.state.value}
                              onValueChange={(val) => {
                                if (val) field.handleChange(val as OrderNoteType);
                              }}
                            >
                              <SelectTrigger className="h-7 text-[11px] min-w-[170px] max-w-[200px] bg-background">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="internal">Staff Note (Internal)</SelectItem>
                                <SelectItem value="customer">Customer Note (Buyer)</SelectItem>
                                <SelectItem value="delivery">Delivery Note (Courier)</SelectItem>
                                <SelectItem value="packaging">Packaging Note (Packer)</SelectItem>
                                <SelectItem value="system">System Note (Automated)</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                        )}
                      </noteForm.Field>

                      <Button
                        type="submit"
                        size="sm"
                        className="h-7 text-xs bg-amber-600 hover:bg-amber-700 text-white cursor-pointer"
                        disabled={isNotePending}
                      >
                        <Send className="h-3 w-3 mr-1" />
                        Record
                      </Button>
                    </div>
                  </form>

                  {/* Filter Pills */}
                  <div className="flex items-center gap-1 overflow-x-auto pb-1 text-xs">
                    {(() => {
                      const allTotal = (order.notes || []).length + (order.customer_note ? 1 : 0);
                      const staffCount = (order.notes || []).filter((n) => n.type === "internal").length;
                      const delivCount = (order.notes || []).filter((n) => n.type === "delivery").length;
                      const packCount = (order.notes || []).filter((n) => n.type === "packaging").length;
                      const sysCount = (order.notes || []).filter((n) => n.type === "system").length;
                      const custCount = order.customer_note ? 1 : 0;

                      return (
                        <>
                          <button
                            type="button"
                            onClick={() => setNoteFilterType("all")}
                            className={`px-2 py-0.5 rounded-full text-[11px] font-medium transition-all cursor-pointer ${noteFilterType === "all"
                              ? "bg-foreground text-background font-semibold"
                              : "bg-muted text-muted-foreground hover:bg-muted/80"
                              }`}
                          >
                            All ({allTotal})
                          </button>
                          <button
                            type="button"
                            onClick={() => setNoteFilterType("internal")}
                            className={`px-2 py-0.5 rounded-full text-[11px] font-medium transition-all flex items-center gap-1 cursor-pointer ${noteFilterType === "internal"
                              ? "bg-amber-600 text-white font-semibold"
                              : "bg-amber-500/10 text-amber-800 dark:text-amber-300 hover:bg-amber-500/20"
                              }`}
                          >
                            <ShieldCheck className="h-3 w-3" />
                            Staff ({staffCount})
                          </button>
                          <button
                            type="button"
                            onClick={() => setNoteFilterType("system")}
                            className={`px-2 py-0.5 rounded-full text-[11px] font-medium transition-all flex items-center gap-1 cursor-pointer ${noteFilterType === "system"
                              ? "bg-sky-600 text-white font-semibold"
                              : "bg-sky-500/10 text-sky-800 dark:text-sky-300 hover:bg-sky-500/20"
                              }`}
                          >
                            <Bot className="h-3 w-3" />
                            System ({sysCount})
                          </button>
                          <button
                            type="button"
                            onClick={() => setNoteFilterType("delivery")}
                            className={`px-2 py-0.5 rounded-full text-[11px] font-medium transition-all flex items-center gap-1 cursor-pointer ${noteFilterType === "delivery"
                              ? "bg-indigo-600 text-white font-semibold"
                              : "bg-indigo-500/10 text-indigo-800 dark:text-indigo-300 hover:bg-indigo-500/20"
                              }`}
                          >
                            <Truck className="h-3 w-3" />
                            Delivery ({delivCount})
                          </button>
                          <button
                            type="button"
                            onClick={() => setNoteFilterType("packaging")}
                            className={`px-2 py-0.5 rounded-full text-[11px] font-medium transition-all flex items-center gap-1 cursor-pointer ${noteFilterType === "packaging"
                              ? "bg-emerald-600 text-white font-semibold"
                              : "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-500/20"
                              }`}
                          >
                            <PackageCheck className="h-3 w-3" />
                            Packing ({packCount})
                          </button>
                          <button
                            type="button"
                            onClick={() => setNoteFilterType("customer")}
                            className={`px-2 py-0.5 rounded-full text-[11px] font-medium transition-all flex items-center gap-1 cursor-pointer ${noteFilterType === "customer"
                              ? "bg-blue-600 text-white font-semibold"
                              : "bg-blue-500/10 text-blue-800 dark:text-blue-300 hover:bg-blue-500/20"
                              }`}
                          >
                            <MessageSquare className="h-3 w-3" />
                            Customer ({custCount})
                          </button>
                        </>
                      );
                    })()}
                  </div>

                  {/* Notes Feed */}
                  <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                    {/* Customer Note Card */}
                    {(noteFilterType === "all" || noteFilterType === "customer") && order.customer_note && (
                      <div className="p-3 rounded-xl border text-xs space-y-1.5 bg-blue-50/70 dark:bg-blue-950/20 border-blue-200 dark:border-blue-800 relative group">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-foreground flex items-center gap-1.5">
                            <Badge className="text-[10px] py-0 px-1.5 bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200 border-blue-300">
                              <MessageSquare className="h-3 w-3 mr-1 inline" />
                              Customer Note
                            </Badge>
                            <span className="text-[11px] text-muted-foreground">{order.customer || "Customer"}</span>
                          </span>
                          <div className="flex items-center gap-1 opacity-80 group-hover:opacity-100 transition-opacity">
                            <button
                              type="button"
                              onClick={() => onEditCustomerNote(order)}
                              className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-blue-200/40 cursor-pointer"
                              title="Edit Customer Note"
                            >
                              <Edit className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onClearCustomerNote(order)}
                              className="p-1 rounded text-muted-foreground hover:text-destructive hover:bg-rose-200/40 cursor-pointer"
                              title="Clear Customer Note"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                        <p className="text-foreground/90 whitespace-pre-wrap italic">&quot;{order.customer_note}&quot;</p>
                      </div>
                    )}

                    {/* Other Notes */}
                    {(() => {
                      const filteredNotes = sortNotesNewestFirst(
                        (order.notes || []).filter((n) => {
                          if (noteFilterType === "all") return true;
                          return n.type === noteFilterType;
                        })
                      );

                      if (filteredNotes.length === 0 && (noteFilterType !== "all" || !order.customer_note)) {
                        return (
                          <div className="p-6 rounded-xl border border-dashed text-center text-xs text-muted-foreground italic bg-muted/10">
                            No notes found for this category.
                          </div>
                        );
                      }

                      return filteredNotes.map((note) => {
                        const isDeliv = note.type === "delivery";
                        const isPack = note.type === "packaging";
                        const isSystem = note.type === "system";

                        const bgClass = isDeliv
                          ? "bg-indigo-50/70 dark:bg-indigo-950/20 border-indigo-200 dark:border-indigo-800"
                          : isPack
                            ? "bg-emerald-50/70 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800"
                            : isSystem
                              ? "bg-sky-50/70 dark:bg-sky-950/20 border-sky-200 dark:border-sky-800"
                              : "bg-amber-500/[0.04] dark:bg-amber-500/10 border-amber-200/60 dark:border-amber-900/40";

                        return (
                          <div
                            key={note.id}
                            className={`p-3 rounded-xl border text-xs space-y-1.5 relative group ${bgClass}`}
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-foreground flex items-center gap-1.5">
                                {isDeliv ? (
                                  <Badge className="text-[10px] py-0 px-1.5 bg-indigo-100 text-indigo-800 dark:bg-indigo-900 dark:text-indigo-200 border-indigo-300">
                                    <Truck className="h-3 w-3 mr-1 inline" />
                                    Delivery Note
                                  </Badge>
                                ) : isPack ? (
                                  <Badge className="text-[10px] py-0 px-1.5 bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200 border-emerald-300">
                                    <PackageCheck className="h-3 w-3 mr-1 inline" />
                                    Packing Note
                                  </Badge>
                                ) : isSystem ? (
                                  <Badge className="text-[10px] py-0 px-1.5 bg-sky-100 text-sky-800 dark:bg-sky-900 dark:text-sky-200 border-sky-300">
                                    <Bot className="h-3 w-3 mr-1 inline text-sky-600 dark:text-sky-400" />
                                    System Note
                                  </Badge>
                                ) : (
                                  <Badge className="text-[10px] py-0 px-1.5 bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200 border-amber-300">
                                    <ShieldCheck className="h-3 w-3 mr-1 inline" />
                                    Staff Note
                                  </Badge>
                                )}
                                <span className="text-[11px] text-muted-foreground">{note.author}</span>
                              </span>
                              <div className="flex items-center gap-1.5">
                                <span className="text-[10px] text-muted-foreground">{formatDateTime(note.created_at)}</span>
                                <button
                                  type="button"
                                  onClick={() => onEditNote(note, order.id)}
                                  className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted/80 opacity-70 group-hover:opacity-100 transition-opacity cursor-pointer"
                                  title="Edit Note"
                                >
                                  <Edit className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onDeleteNote(
                                      note.id,
                                      order.id,
                                      note.text,
                                      note.type,
                                      order
                                    )
                                  }
                                  className="p-1 rounded text-muted-foreground hover:text-destructive hover:bg-rose-500/10 opacity-70 group-hover:opacity-100 transition-opacity cursor-pointer"
                                  title="Delete Note"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </div>
                            </div>
                            <p className="text-foreground/90 whitespace-pre-wrap">{note.text}</p>
                          </div>
                        );
                      });
                    })()}
                  </div>
                </TabsContent>

                {/* TAB 2: ACTIVITY TIMELINE */}
                <TabsContent value="activity" className="space-y-3 mt-3">
                  {!order.events || order.events.length === 0 ? (
                    <div className="p-8 rounded-xl border border-dashed text-center text-xs text-muted-foreground italic bg-muted/10">
                      No activity logged yet for this order.
                    </div>
                  ) : (
                    <div className="border-l-2 border-muted ml-3 space-y-4 pl-4 text-xs py-2">
                      {order.events.map((ev) => (
                        <div key={ev.id} className="relative">
                          <div
                            className={`absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full ring-4 ring-background ${
                              ev.event_type === "sms_sent" ? "bg-sky-500" : "bg-amber-500"
                            }`}
                          />
                          <p className="font-medium text-foreground">
                            {ev.event_type === "sms_sent" && (
                              <MessageSquare className="h-3 w-3 text-sky-600 inline mr-1" />
                            )}
                            {ev.message}
                          </p>
                          <p className="text-[10px] text-muted-foreground mt-0.5">
                            {ev.actor || (ev.event_type === "sms_sent" ? "SMS Gateway" : "System")} •{" "}
                            {formatDateTime(ev.created_at)}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </TabsContent>
              </Tabs>
            </div>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* 3. STICKY BOTTOM ACTION DOCK */}
        {/* ========================================================================= */}
        <div className="px-4 sm:px-5 py-2.5 sm:py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t bg-card/90 backdrop-blur-md shrink-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          {/* Primary / Advance + Status Group */}
          <div className="flex items-center gap-2 w-full sm:w-auto">
            {nextStatusLabel && (
              <Button
                size="sm"
                className="bg-amber-600 hover:bg-amber-700 text-white font-medium text-xs h-8 cursor-pointer shadow-xs flex-1 sm:flex-initial truncate"
                disabled={isStatusPending}
                onClick={() => onQuickAdvanceStatus(order)}
              >
                <ArrowRight className="h-3.5 w-3.5 mr-1.5 shrink-0" />
                <span className="truncate">{nextStatusLabel}</span>
              </Button>
            )}

            <Button
              size="sm"
              variant="outline"
              className="text-xs h-8 cursor-pointer shrink-0"
              onClick={() => onUpdateStatus(order)}
              title="Change Order Status"
            >
              <RefreshCw className="h-3.5 w-3.5 sm:mr-1 text-amber-600" />
              <span className="hidden xs:inline sm:inline">Status</span>
            </Button>
          </div>

          {/* Secondary Actions Group */}
          <div className="flex items-center justify-end gap-1.5 sm:gap-2 w-full sm:w-auto">
            <Button
              size="sm"
              variant="outline"
              className="text-xs h-8 text-sky-700 hover:text-sky-800 hover:bg-sky-50 dark:text-sky-400 border-sky-300 dark:border-sky-800 cursor-pointer flex-1 sm:flex-initial"
              onClick={() => setIsSmsModalOpen(true)}
              title="Send SMS to Customer via SMSBangladesh"
            >
              <MessageSquare className="h-3.5 w-3.5 sm:mr-1 text-sky-600" />
              <span>SMS</span>
            </Button>

            <Button
              size="sm"
              variant="outline"
              className="text-xs h-8 cursor-pointer flex-1 sm:flex-initial"
              onClick={() => {
                onOpenChange(false);
                onEditOrder(order);
              }}
            >
              <Edit className="h-3.5 w-3.5 sm:mr-1 text-blue-600" />
              <span>Edit</span>
            </Button>

            <Button
              size="sm"
              variant="outline"
              className="text-xs h-8 bg-amber-500/10 hover:bg-amber-500/20 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-700 cursor-pointer flex-1 sm:flex-initial"
              onClick={() => onPrintInvoice([order])}
              title="Print 58mm thermal sticker label"
            >
              <Printer className="h-3.5 w-3.5 sm:mr-1 text-amber-600" />
              <span className="hidden sm:inline">58mm </span>Label
            </Button>

            <Button
              size="sm"
              variant="outline"
              className="text-xs h-8 text-destructive hover:bg-destructive/10 cursor-pointer px-2.5 sm:px-3 shrink-0"
              onClick={() => {
                onDeleteOrder(order);
              }}
              title="Delete Order"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </SheetContent>
      <SteadfastRecreateDialog
        isOpen={isRecreateModalOpen}
        onClose={() => setIsRecreateModalOpen(false)}
        order={order}
        diffItems={diffResult.diffItems}
        nextInvoice={nextRevisionInvoice}
        onConfirmRecreate={handleConfirmRecreate}
        onSaveWithoutRecreate={async () => {
          setIsRecreateModalOpen(false);
        }}
        isProcessing={isRecreatingSteadfast}
      />
      <OrderSmsDialog
        open={isSmsModalOpen}
        onOpenChange={setIsSmsModalOpen}
        order={order}
        onSmsSentSuccess={() => {
          if (onUpdateOrder && order) {
            onUpdateOrder(order);
          }
        }}
      />
      <DispatchScheduleDialog
        open={isScheduleDialogOpen}
        onOpenChange={setIsScheduleDialogOpen}
        orderNumbers={[order.order_number || order.id]}
        initialPaused={Boolean(order.is_paused)}
        initialSendingDate={order.sending_date || null}
        initialPauseReason={order.pause_reason || ""}
        initialUrgent={Boolean(order.is_urgent)}
        isSubmitting={isUpdatingDispatch}
        onConfirm={handleSaveDispatchSchedule}
      />
    </Sheet>
  );
}

