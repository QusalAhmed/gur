"use client";

import * as React from "react";
import {
  Plus,
  Search,
  Edit,
  Trash2,
  User,
  MapPin,
  Truck,
  Building,
  RefreshCw,
  PackageCheck,
  PackagePlus,
  Check,
  Database,
  CreditCard,
  MessageSquare,
  ShieldCheck,
  Minus,
  Receipt,
  Clock,
  Calendar,
  X,
  Link2,
  Loader2,
  Flame,
  PauseCircle,
  PlayCircle,
  CalendarClock,
  Sparkles,
  Scale,
} from "lucide-react";
import { lookupZipCodeAction } from "@/actions/ai-address";
import type { ZipLookupResult } from "@/lib/gemini/zip-lookup";
import {
  searchInquiryByRefCodeAction,
  type CustomerLookupResult,
  type InquiryLookupResult,
} from "@/actions/new-order-ops";
import { CustomerPhoneLookupCard } from "@/components/admin/customer-phone-lookup-card";
import {
  resolveGeoLocationForOrderForm,
  type CustomerSavedAddressOption,
} from "@/lib/customer-autofill";
import {
  DbGeoDivision,
  DbGeoDistrict,
} from "@/lib/supabase";
import {
  updateOrderNoteAction,
  deleteOrderNoteAction,
  addOrderNoteAction,
} from "@/actions/orders";
import { DistrictCombobox } from "@/components/admin/district-combobox";
import { SteadfastDeliveryRecordBadge } from "@/components/admin/steadfast-delivery-record-badge";
import { ProductPickerModal } from "@/components/admin/orders/product-picker-modal";
import {
  GeminiOrderExtractDialog,
  type ApplyExtractedOrderPayload,
} from "@/components/admin/gemini-order-extract-dialog";
import {
  buildOrderItemsFromCartEntries,
  inferPackageType,
  type PickerCartEntry,
} from "@/lib/product-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ResponsiveDialog as Dialog,
  ResponsiveDialogContent as DialogContent,
  ResponsiveDialogDescription as DialogDescription,
  ResponsiveDialogFooter as DialogFooter,
  ResponsiveDialogHeader as DialogHeader,
  ResponsiveDialogTitle as DialogTitle,
} from "@/components/ui/responsive-dialog";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { useForm } from "@tanstack/react-form";
import {
  FormFieldItem,
  FormFieldLabel,
  FormFieldError,
  createShallowSelector,
} from "@/components/ui/tanstack-form";
import { cn, formatDateTime, extractRefToken } from "@/lib/utils";
import { useSiteSettings } from "@/hooks/use-site-settings";
import { Order, OrderItem, OrderEvent, OrderNote, OrderNoteType, CatalogProduct, ORDER_CANCELLATION_REASONS } from "@/types/order";
import {
  isOrderDeliveredStatus,
  getOrderAdvancePaid,
  getOrderAmountPaidAfterDelivery,
} from "@/lib/order-payment-utils";
import {
  calculateOrderTotalWeightKg,
  resolveOrderItemUnitWeightGrams,
  formatWeightKgDisplay,
} from "@/lib/order-weight";
import {
  formatSendingDateDisplay,
  getDhakaTodayIsoDate,
  normalizeSendingDate,
} from "@/lib/order-dispatch";
import { addDays, format as formatDateFns } from "date-fns";
import { toZonedTime } from "date-fns-tz";
import { DHAKA_TIMEZONE } from "@/lib/admin-format";
import {
  orderFormSchema,
  orderCustomerSchema,
  orderPhoneSchema,
  orderAlternativePhoneSchema,
  orderShippingPhoneSchema,
  orderRecipientNameSchema,
  orderEmailSchema,
  orderDivisionSchema,
  orderDistrictSchema,
  orderPostalCodeSchema,
  orderAddressLineSchema,
  orderShippingTotalSchema,
  orderDiscountTotalSchema,
  orderAdvancePaidSchema,
  orderAmountPaidSchema,
  orderCustomerNoteSchema,
  orderCourierNameSchema,
  BANGLADESH_COURIERS,
  sanitizeCourierName,
  isFieldRequiredForStatus,
  validateWithZod,
} from "@/lib/validations/order";

export interface OrderFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "create" | "edit";
  order?: Order | null;
  initialPhone?: string | null;
  defaultStatus?: Order["status"];
  onSave: (order: Order, mode: "create" | "edit") => Promise<void> | void;
  geoDivisions: DbGeoDivision[];
  geoDistricts: DbGeoDistrict[];
  setGeoDistricts?: React.Dispatch<React.SetStateAction<DbGeoDistrict[]>>;
  availableCatalogProducts: CatalogProduct[];
  showToast?: (message: string, type?: "success" | "info" | "destructive") => void;
}

const PACKAGE_TYPES = ["Jar", "Foil", "Bottle", "Box"] as const;

function detectItemPackageType(name?: string, packType?: string): string {
  if (packType) {
    const pt = packType.toLowerCase();
    if (pt === "jar") return "Jar";
    if (pt === "foil") return "Foil";
    if (pt === "bottle") return "Bottle";
    if (pt === "box") return "Box";
  }
  if (!name) return "Jar";
  const lower = name.toLowerCase();
  if (lower.includes("foil") || lower.includes("pouch")) return "Foil";
  if (lower.includes("bottle") || lower.includes("jerrycan") || lower.includes("liquid")) return "Bottle";
  if (lower.includes("box") || lower.includes("block") || lower.includes("drum") || lower.includes("tote") || lower.includes("pail") || lower.includes("bag")) return "Box";
  return "Jar";
}

function toDatetimeLocalString(dateInput?: string | Date | null): string {
  if (!dateInput) return "";
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) return "";
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hours = String(d.getHours()).padStart(2, "0");
  const minutes = String(d.getMinutes()).padStart(2, "0");
  return `${year}-${month}-${day}T${hours}:${minutes}`;
}

function fromDatetimeLocalString(val: string): string {
  if (!val) return new Date().toISOString();
  const d = new Date(val);
  return isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

interface OrderEditNoteItemProps {
  note: OrderNote;
  onSave: (id: string, text: string, type: OrderNoteType) => Promise<void>;
  onCancel: () => void;
  isUpdating: boolean;
}

function OrderEditNoteItem({ note, onSave, onCancel, isUpdating }: OrderEditNoteItemProps) {
  const initialType: OrderNoteType =
    note.type === "delivery_note"
      ? "delivery"
      : note.type === "packaging_note"
      ? "packaging"
      : note.type === "internal_staff_note"
      ? "internal"
      : (note.type as OrderNoteType);

  const [text, setText] = React.useState(note.text);
  const [type, setType] = React.useState<OrderNoteType>(initialType);

  return (
    <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs space-y-2.5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <span className="font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-1.5 text-xs">
          <Edit className="h-3.5 w-3.5 text-amber-600 shrink-0" />
          <span className="truncate">Editing Note ({note.author})</span>
        </span>
        <Select
          value={type}
          onValueChange={(val) => {
            if (val) setType(val as OrderNoteType);
          }}
        >
          <SelectTrigger className="h-8 sm:h-7 text-[11px] font-medium bg-background w-full sm:w-auto sm:min-w-[150px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="z-[70]">
            <SelectItem value="internal">Internal Staff Note</SelectItem>
            <SelectItem value="system">System Note</SelectItem>
            <SelectItem value="packaging">Packaging Note</SelectItem>
            <SelectItem value="delivery">Delivery Note</SelectItem>
            <SelectItem value="customer">Customer Instruction</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <Textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={2}
        className="text-xs bg-background"
        placeholder="Edit note text..."
        autoFocus
      />

      <div className="flex items-center justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onCancel}
          className="h-7 text-xs px-2.5 cursor-pointer"
          disabled={isUpdating}
        >
          <X className="h-3 w-3 mr-1" />
          Cancel
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={() => onSave(note.id, text, type)}
          className="bg-amber-600 hover:bg-amber-700 text-white h-7 text-xs px-2.5 cursor-pointer"
          disabled={isUpdating}
        >
          <Check className="h-3 w-3 mr-1" />
          {isUpdating ? "Saving..." : "Save Note"}
        </Button>
      </div>
    </div>
  );
}

interface OrderNewNoteComposerProps {
  onAddNote: (text: string, type: OrderNoteType) => Promise<void>;
  pendingNoteRef: React.MutableRefObject<{ text: string; type: OrderNoteType }>;
}

function OrderNewNoteComposer({ onAddNote, pendingNoteRef }: OrderNewNoteComposerProps) {
  const [noteType, setNoteType] = React.useState<OrderNoteType>("internal");
  const [noteText, setNoteText] = React.useState("");

  React.useEffect(() => {
    pendingNoteRef.current = { text: noteText, type: noteType };
  }, [noteText, noteType, pendingNoteRef]);

  const handleAdd = async () => {
    const text = noteText.trim();
    if (!text) return;
    setNoteText("");
    await onAddNote(text, noteType);
  };

  return (
    <div className="space-y-2.5 pt-3 border-t">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
          <MessageSquare className="h-3.5 w-3.5 text-amber-600 shrink-0" />
          Add New Note
        </Label>
        <Select
          value={noteType}
          onValueChange={(val) => {
            if (val) setNoteType(val as OrderNoteType);
          }}
        >
          <SelectTrigger id="order_form_new_note_type" className="h-8 sm:h-7 text-[11px] font-medium bg-background w-full sm:w-auto sm:min-w-[150px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="z-[70]">
            <SelectItem value="internal">Internal Staff Note</SelectItem>
            <SelectItem value="system">System Note</SelectItem>
            <SelectItem value="packaging">Packaging Note</SelectItem>
            <SelectItem value="delivery">Delivery Note</SelectItem>
            <SelectItem value="customer">Customer Instruction</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <Textarea
        id="order_form_new_note_text"
        placeholder={
          noteType === "packaging"
            ? "e.g. Double bubble wrap glass jars, inspect seals, affix fragile label..."
            : noteType === "delivery"
              ? "e.g. Call before delivery, gate code, delivery after 4 PM..."
              : noteType === "system"
                ? "e.g. Automated system trigger, external synchronization notice..."
                : noteType === "customer"
                  ? "e.g. Special customer request or customization instructions..."
                  : "e.g. Phone verification note, manager approved adjustment, staff remarks..."
        }
        value={noteText}
        onChange={(e) => setNoteText(e.target.value)}
        rows={2}
        className="text-xs bg-background"
      />
      <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2 pt-0.5">
        <p className="text-[10px] text-muted-foreground">
          {noteType === "internal"
            ? "Internal notes visible to staff only."
            : noteType === "packaging"
              ? "Packaging notes appear on packing lists."
              : noteType === "delivery"
                ? "Delivery notes provide instructions to couriers."
                : noteType === "system"
                  ? "System notes record automated updates and system triggers."
                  : "Customer requests recorded against this order."}
        </p>
        <Button
          id="btn-add-order-note"
          type="button"
          size="sm"
          onClick={handleAdd}
          disabled={!noteText.trim()}
          className="bg-amber-600 hover:bg-amber-700 text-white text-xs h-8 sm:h-7 px-3 sm:px-2.5 w-full sm:w-auto cursor-pointer shadow-xs disabled:opacity-50 shrink-0"
        >
          <Plus className="h-3 w-3 mr-1" />
          Add Note
        </Button>
      </div>
    </div>
  );
}

export function OrderFormDialog({
  open,
  onOpenChange,
  mode,
  order,
  initialPhone,
  defaultStatus,
  onSave,
  geoDivisions,
  geoDistricts,
  setGeoDistricts,
  availableCatalogProducts,
  showToast,
}: OrderFormDialogProps) {
  const { currency } = useSiteSettings();
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  // Product Selection Modal state (internal to this dialog)
  const [isProductModalOpen, setIsProductModalOpen] = React.useState(false);
  const pendingNoteRef = React.useRef<{ text: string; type: OrderNoteType }>({
    text: "",
    type: "internal",
  });
  const [notesList, setNotesList] = React.useState<OrderNote[]>([]);
  const [editingNoteId, setEditingNoteId] = React.useState<string | null>(null);
  const [isUpdatingNote, setIsUpdatingNote] = React.useState(false);

  // Helper: Add note to list and optionally sync if in edit mode
  const handleAddNote = async (textToAdd: string, typeToAdd: OrderNoteType) => {
    const text = textToAdd.trim();
    if (!text) {
      if (showToast) showToast("Please enter note text first.", "info");
      return;
    }

    const nowStr = new Date().toISOString();
    const newNoteId = `note-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const newNote: OrderNote = {
      id: newNoteId,
      author: typeToAdd === "system" ? "System" : typeToAdd === "customer" ? (order?.customer || "Customer") : "Admin Staff",
      text,
      type: typeToAdd,
      created_at: nowStr,
    };

    setNotesList((prev) => [newNote, ...prev]);
    pendingNoteRef.current = { text: "", type: "internal" };

    if (typeToAdd === "customer") {
      form.setFieldValue("customer_note", text);
    }

    if (mode === "edit" && order?.id) {
      try {
        await addOrderNoteAction(order.id, newNote, order);
        if (showToast) showToast("Note added and synced to order.", "success");
      } catch (err: any) {
        console.warn("Could not immediately persist note:", err);
        if (showToast) showToast("Note added to form. Click 'Save Changes' to finalize.", "info");
      }
    } else {
      if (showToast) showToast("Note added to order.", "success");
    }
  };

  // Helper: Start editing a note
  const handleStartEditNote = (n: OrderNote) => {
    setEditingNoteId(n.id);
  };

  // Helper: Cancel editing
  const handleCancelEditNote = () => {
    setEditingNoteId(null);
  };

  // Helper: Save edited note
  const handleSaveEditNote = async (noteId: string, textToSave: string, typeToSave: OrderNoteType) => {
    const text = textToSave.trim();
    if (!text) {
      if (showToast) showToast("Note content cannot be empty.", "destructive");
      return;
    }

    setIsUpdatingNote(true);
    try {
      const updated = notesList.map((n) =>
        n.id === noteId ? { ...n, text, type: typeToSave } : n
      );
      setNotesList(updated);

      if (typeToSave === "customer" || noteId === "customer_note") {
        form.setFieldValue("customer_note", text);
      }

      if (mode === "edit" && order?.id) {
        try {
          await updateOrderNoteAction(order.id, noteId, text, typeToSave, order);
          if (showToast) showToast("Note updated successfully.", "success");
        } catch (err: any) {
          console.warn("Could not immediately sync note update to DB:", err);
          if (showToast) showToast("Note updated. Click 'Save Changes' to finalize.", "info");
        }
      } else {
        if (showToast) showToast("Note updated.", "success");
      }

      setEditingNoteId(null);
    } catch (err: any) {
      console.error("Failed to update note:", err);
      if (showToast) showToast("Failed to update note.", "destructive");
    } finally {
      setIsUpdatingNote(false);
    }
  };

  // Helper: Delete note from list and sync
  const handleDeleteNote = async (noteId: string) => {
    const noteToDelete = notesList.find((n) => n.id === noteId);
    if (!noteToDelete) return;

    const updated = notesList.filter((n) => n.id !== noteId);
    setNotesList(updated);

    if (noteToDelete.type === "customer" || noteId === "customer_note") {
      form.setFieldValue("customer_note", "");
    }

    if (editingNoteId === noteId) {
      setEditingNoteId(null);
    }

    if (mode === "edit" && order?.id) {
      try {
        await deleteOrderNoteAction(order.id, noteId, order);
        if (showToast) showToast("Note deleted successfully.", "success");
      } catch (err: any) {
        console.warn("Could not immediately sync note deletion:", err);
        if (showToast) showToast("Note removed from form. Click 'Save Changes' to finalize.", "info");
      }
    } else {
      if (showToast) showToast("Note removed.", "info");
    }
  };

  // Reference Code & Web Touchpoint
  const [refCodeInput, setRefCodeInput] = React.useState(
    order?.attribution?.inquiry_ref_code ? `#${order.attribution.inquiry_ref_code}` : ""
  );
  const [isSearchingRefCode, setIsSearchingRefCode] = React.useState(false);
  const [matchedInquiry, setMatchedInquiry] = React.useState<InquiryLookupResult | null>(null);
  const [isLookingUpZip, setIsLookingUpZip] = React.useState(false);
  const [zipLookupHint, setZipLookupHint] = React.useState<ZipLookupResult | null>(null);
  const [zipLookupError, setZipLookupError] = React.useState<string | null>(null);
  const [isAiExtractOpen, setIsAiExtractOpen] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      const existingRef = order?.attribution?.inquiry_ref_code;
      setRefCodeInput(existingRef ? `#${existingRef}` : "");
      setMatchedInquiry(null);
      setZipLookupHint(null);
      setZipLookupError(null);
      setIsAiExtractOpen(false);
    }
  }, [open, order]);

  // Handle ref code lookup
  const handleRefCodeLookup = async () => {
    const raw = extractRefToken(refCodeInput);
    if (!raw) return;
    setIsSearchingRefCode(true);
    try {
      const res = await searchInquiryByRefCodeAction(raw);
      if (res.ok && res.data) {
        setMatchedInquiry(res.data);
        setRefCodeInput(`#${res.data.refCode}`);
        if (showToast) {
          showToast(`Matched web session: #${res.data.refCode}`, "success");
        }
        // Auto fill phone if empty
        const curPhone = form.getFieldValue("phone");
        if (res.data.customerPhone && !curPhone) {
          form.setFieldValue("phone", res.data.customerPhone);
        }
      } else {
        setMatchedInquiry(null);
        if (showToast) {
          showToast("No active web session found for this reference code.", "info");
        }
      }
    } catch (err: any) {
      if (showToast) {
        showToast(err.message || "Failed to search reference code", "destructive");
      }
    } finally {
      setIsSearchingRefCode(false);
    }
  };

  // TanStack Form instance
  const form = useForm({
    canSubmitWhenInvalid: true,
    defaultValues: {
      customer: (mode === "edit" && order?.customer ? order.customer : "") || "",
      phone: (mode === "edit" && order?.phone ? order.phone : initialPhone || "") || "",
      alternative_phone: (mode === "edit" && order?.alternative_phone ? order.alternative_phone : "") || "",
      different_shipping_recipient: mode === "edit" && Boolean(
        (order?.shipping_phone && order.shipping_phone !== order.phone) ||
        (order?.address?.phone && order.address.phone !== order.phone) ||
        (order?.address?.recipient_name && order.address.recipient_name !== order.customer) ||
        (order?.recipient_name && order.recipient_name !== order.customer)
      ),
      shipping_recipient_name: (mode === "edit" ? (order?.address?.recipient_name || order?.recipient_name || "") : "") || "",
      shipping_phone: (mode === "edit" ? (order?.address?.phone || order?.shipping_phone || "") : "") || "",
      email: (mode === "edit" && order?.email ? order.email : "") || "",
      division: (mode === "edit" && order?.address?.division ? order.address.division : "") || "",
      district: (mode === "edit" && order?.address?.district ? order.address.district : "") || "",
      postal_code: (mode === "edit" ? (order?.address?.postal_code || (order?.address as any)?.zip || "") : "") || "",
      address_line: (mode === "edit" && order?.address?.address_line ? order.address.address_line : "") || "",
      channel: (mode === "edit" ? (order?.channel || "") : "") as Order["channel"],
      method: (mode === "edit" ? (order?.method || "cod") : "cod") as Order["method"],
      status: (mode === "edit" ? (order?.status || "confirmed") : (defaultStatus || "pending")) as Order["status"],
      payment: (mode === "edit" ? (order?.payment || "unpaid") : "unpaid") as Order["payment"],
      fulfillment: (mode === "edit" ? (order?.fulfillment || "unfulfilled") : "unfulfilled") as Order["fulfillment"],
      shipping_total:
        mode === "edit"
          ? (order?.shipping_total ?? ("" as any))
          : ("" as any),
      discount_total: mode === "edit" ? (order?.discount_total ?? 0) : 0,
      advance_paid: mode === "edit" ? getOrderAdvancePaid(order || {}) : 0,
      amount_paid: mode === "edit" ? getOrderAmountPaidAfterDelivery(order || {}) : 0,
      customer_note: mode === "edit" ? (order?.customer_note || "") : "",
      staff_note: "",
      delivery_note: "",
      packaging_note: "",
      courier_name: mode === "edit" ? sanitizeCourierName(order?.courier_name) : "",
      cancel_reason: mode === "edit" ? (order?.cancel_reason || "") : "",
      order_date: mode === "edit" && order?.date
        ? toDatetimeLocalString(order.date)
        : toDatetimeLocalString(new Date()),
      is_paused: mode === "edit" ? Boolean(order?.is_paused) : false,
      sending_date: mode === "edit" ? (normalizeSendingDate(order?.sending_date) || "") : "",
      pause_reason: mode === "edit" ? (order?.pause_reason || "") : "",
      is_urgent: mode === "edit" ? Boolean(order?.is_urgent) : false,
      items: (mode === "edit" && order?.items ? order.items.map((it) => ({ ...it })) : []) as OrderItem[],
    },
    onSubmitInvalid: ({ formApi }) => {
      const currentStatus = formApi.getFieldValue("status");
      const fieldEntries = Object.entries(formApi.state.fieldMeta);
      const invalidEntry = fieldEntries.find(([fieldName, meta]) => {
        if (!meta?.errors || meta.errors.length === 0) return false;
        const isReq = isFieldRequiredForStatus(fieldName as any, currentStatus);
        const val = formApi.getFieldValue(fieldName as any) as unknown;
        const isStringEmpty = typeof val === "string" && (val as string).trim().length === 0;
        if (!isReq && (!val || isStringEmpty)) {
          return false;
        }
        return true;
      });
      const firstError = invalidEntry?.[1]?.errors?.[0];
      const errorMsg =
        typeof firstError === "string"
          ? firstError
          : (firstError as unknown as { message?: string })?.message || "Please complete all mandatory order fields before submitting.";
      if (showToast && errorMsg) {
        showToast(errorMsg, "destructive");
      }
    },
    onSubmit: async ({ value }) => {
      const validation = orderFormSchema.safeParse(value);
      if (!validation.success) {
        const firstIssue = validation.error.issues[0];
        const errorMsg = firstIssue?.message || "Please fix validation errors.";
        if (showToast) {
          showToast(errorMsg, "destructive");
        }
        return;
      }

      const valid = validation.data;
      setIsSubmitting(true);
      try {
        const subtotal = valid.items.reduce((sum, item) => sum + item.line_total, 0);
        const shipping_total: number | null =
          valid.shipping_total === undefined ||
          valid.shipping_total === null ||
          Number.isNaN(Number(valid.shipping_total))
            ? null
            : Math.max(0, Number(valid.shipping_total));
        const discount_total = Number(valid.discount_total) || 0;
        const grand_total = Math.max(0, subtotal - discount_total + (shipping_total ?? 0));
        const nowStr = new Date().toISOString();

        const normalizedItems: OrderItem[] = valid.items.map((it) => {
          const unitGrams = resolveOrderItemUnitWeightGrams(it, availableCatalogProducts);
          return {
            ...it,
            weight_grams: unitGrams > 0 ? unitGrams : it.weight_grams ?? undefined,
            weight_kg:
              unitGrams > 0
                ? Math.round((unitGrams / 1000) * 1000) / 1000
                : it.weight_kg ?? undefined,
          };
        });
        const totalWeightKg = calculateOrderTotalWeightKg(
          normalizedItems,
          availableCatalogProducts
        );

        const isDelivered = isOrderDeliveredStatus(valid.status);
        let finalAdvancePaid = Math.min(grand_total, Math.max(0, Number(valid.advance_paid) || 0));
        let finalAmountPaid = isDelivered
          ? Math.min(grand_total, Math.max(0, Number(valid.amount_paid) || 0))
          : 0;

        if (!isDelivered) {
          finalAmountPaid = 0;
          if (valid.payment === "paid") {
            finalAdvancePaid = finalAdvancePaid > 0 ? Math.min(grand_total, finalAdvancePaid) : grand_total;
          } else if (valid.payment === "unpaid") {
            finalAdvancePaid = 0;
          } else if (valid.payment === "partially_paid") {
            finalAdvancePaid = Math.min(grand_total, Math.max(0, finalAdvancePaid));
          }
        } else {
          if (valid.status === "delivered" || valid.payment === "paid") {
            finalAmountPaid = grand_total;
          } else if (valid.payment === "unpaid") {
            finalAmountPaid = 0;
          } else if (valid.payment === "partially_paid") {
            finalAmountPaid = Math.min(grand_total, Math.max(finalAdvancePaid, finalAmountPaid));
          }
        }

        const newNoteClean = pendingNoteRef.current.text.trim();
        const pendingType = pendingNoteRef.current.type;
        let extraStaffNote = valid.staff_note || "";
        let extraPackagingNote = valid.packaging_note || "";
        let extraCustomerNote = valid.customer_note || "";

        if (newNoteClean) {
          if (pendingType === "internal") {
            extraStaffNote = extraStaffNote ? `${extraStaffNote}\n${newNoteClean}` : newNoteClean;
          } else if (pendingType === "packaging") {
            extraPackagingNote = extraPackagingNote ? `${extraPackagingNote}\n${newNoteClean}` : newNoteClean;
          } else if (pendingType === "customer") {
            extraCustomerNote = extraCustomerNote ? `${extraCustomerNote}\n${newNoteClean}` : newNoteClean;
          }
        }

        if (mode === "create") {
          const effectiveRecipientName = valid.different_shipping_recipient
            ? (valid.shipping_recipient_name?.trim() || valid.customer.trim())
            : valid.customer.trim();
          const effectiveShippingPhone = valid.different_shipping_recipient
            ? (valid.shipping_phone?.trim() || valid.phone.trim())
            : valid.phone.trim();

          const cleanChannel = (valid.channel || "").trim();
          const baseAttr = order?.attribution || {};
          let orderAttribution: Record<string, any> | undefined = undefined;
          if (cleanChannel !== "web" && matchedInquiry) {
            const meta = matchedInquiry.metaTracking || {};
            orderAttribution = {
              ...baseAttr,
              ...(cleanChannel ? { channel_source: cleanChannel } : {}),
              inquiry_ref_code: matchedInquiry.refCode,
              fbp: matchedInquiry.fbp || meta.fbp || baseAttr.fbp || null,
              fbc: matchedInquiry.fbc || meta.fbc || baseAttr.fbc || null,
              client_ip: matchedInquiry.clientIp || meta.client_ip_address || baseAttr.client_ip || null,
              user_agent: meta.client_user_agent || baseAttr.user_agent || null,
              event_source_url: meta.event_source_url || null,
              meta_tracking: {
                ...meta,
                ...(baseAttr.meta_tracking || {}),
                fbp: matchedInquiry.fbp || meta.fbp || baseAttr.fbp || null,
                fbc: matchedInquiry.fbc || meta.fbc || baseAttr.fbc || null,
                client_ip_address: matchedInquiry.clientIp || meta.client_ip_address || null,
                matched_ref_code: matchedInquiry.refCode,
                matched_at: new Date().toISOString(),
              },
            };
          } else if (cleanChannel !== "web" && refCodeInput.trim()) {
            const cleanRef = extractRefToken(refCodeInput).replace(/^#/, "");
            orderAttribution = {
              ...baseAttr,
              ...(cleanChannel ? { channel_source: cleanChannel } : {}),
              inquiry_ref_code: cleanRef,
              meta_tracking: {
                ...(baseAttr.meta_tracking || {}),
                matched_ref_code: cleanRef,
              },
            };
          } else {
            const { inquiry_ref_code: _discard, channel_source: _discardSource, ...restAttr } = baseAttr;
            orderAttribution = {
              ...restAttr,
              ...(cleanChannel ? { channel_source: cleanChannel } : {}),
            };
          }

          const createdOrder: Order = {
            id: "",
            customer: valid.customer.trim(),
            phone: valid.phone,
            alternative_phone: valid.alternative_phone || "",
            shipping_phone: effectiveShippingPhone,
            recipient_name: effectiveRecipientName,
            email: valid.email || "",
            address: {
              division: valid.division || "",
              district: valid.district || "",
              postal_code: valid.postal_code || "",
              address_line: valid.address_line || "",
              recipient_name: effectiveRecipientName,
              phone: effectiveShippingPhone,
            },
            status: valid.status,
            payment: valid.payment,
            fulfillment: valid.fulfillment,
            method: valid.method,
            channel: valid.channel as Order["channel"],
            subtotal,
            discount_total,
            shipping_total,
            grand_total,
            advance_paid: finalAdvancePaid,
            amount_paid: finalAmountPaid,
            currency: currency || "BDT",
            date: valid.order_date
              ? fromDatetimeLocalString(valid.order_date)
              : nowStr,
            customer_note: (() => {
              const custNoteInList = notesList.find((n) => n.type === "customer");
              if (custNoteInList) return custNoteInList.text.trim();
              if (newNoteClean && pendingType === "customer") return newNoteClean;
              return extraCustomerNote || valid.customer_note || "";
            })(),
            courier_name: valid.courier_name || "",
            cancel_reason: valid.cancel_reason || "",
            is_paused: ["shipped", "delivered", "partially_delivered", "cancelled", "returned"].includes(valid.status)
              ? false
              : Boolean(valid.is_paused),
            sending_date: normalizeSendingDate(valid.sending_date),
            pause_reason: valid.pause_reason ? valid.pause_reason.trim() : null,
            is_urgent: Boolean(valid.is_urgent),
            total_weight_kg: totalWeightKg,
            items: normalizedItems,
            notes: (() => {
              const finalNotes: OrderNote[] = notesList.filter((n) => n.type !== "customer");
              if (newNoteClean && pendingType !== "customer") {
                finalNotes.unshift({
                  id: `note-${Date.now()}`,
                  author: "Admin Staff",
                  text: newNoteClean,
                  type: pendingType,
                  created_at: nowStr,
                });
              }
              if (valid.delivery_note && valid.delivery_note.trim()) {
                const hasDeliv = finalNotes.some(
                  (n) => (n.type === "delivery" || n.type === "delivery_note") && n.text.trim() === valid.delivery_note.trim()
                );
                if (!hasDeliv) {
                  finalNotes.push({
                    id: `note-deliv-${Date.now()}`,
                    author: "Admin Staff",
                    text: valid.delivery_note.trim(),
                    type: "delivery",
                    created_at: nowStr,
                  });
                }
              }
              return finalNotes;
            })(),
            events: [
              {
                id: `ev-${Date.now()}`,
                event_type: "placed",
                message: valid.items.length > 0
                  ? `Manual order created by staff${valid.channel ? ` (${valid.channel})` : ""}${valid.courier_name ? ` via ${valid.courier_name}` : ""}`
                  : `Draft order created (${valid.status.replace(/_/g, " ")}) without items`,
                actor: "Admin Staff",
                created_at: nowStr,
              },
            ],
            attribution: orderAttribution,
          };

          await onSave(createdOrder, "create");
          onOpenChange(false);
        } else {
          if (!order) return;
          const editEvent: OrderEvent = {
            id: `ev-${Date.now()}`,
            event_type: "order_edited",
            message: `Order updated: ${valid.items.length} item(s), total ৳ ${grand_total.toLocaleString()}${
              finalAdvancePaid > 0 ? `, advance paid ৳ ${finalAdvancePaid.toLocaleString()}` : ""
            }${
              isDelivered && finalAmountPaid > 0 ? `, total paid ৳ ${finalAmountPaid.toLocaleString()}` : ""
            }${valid.courier_name ? `, courier: ${valid.courier_name}` : ""}`,
            actor: "Admin Staff",
            created_at: nowStr,
          };

          // Filter out customer notes from notes table array (customer note lives in customer_note column)
          const updatedNotes: OrderNote[] = notesList.filter((n) => n.type !== "customer");
          if (newNoteClean && pendingType !== "customer") {
            updatedNotes.unshift({
              id: `note-${Date.now()}`,
              author: "Admin Staff",
              text: newNoteClean,
              type: pendingType,
              created_at: nowStr,
            });
          }
          if (valid.delivery_note && valid.delivery_note.trim()) {
            const hasDeliv = updatedNotes.some(
              (n) => (n.type === "delivery" || n.type === "delivery_note") && n.text.trim() === valid.delivery_note.trim()
            );
            if (!hasDeliv) {
              updatedNotes.unshift({
                id: `note-deliv-${Date.now()}`,
                author: "Admin Staff",
                text: valid.delivery_note.trim(),
                type: "delivery",
                created_at: nowStr,
              });
            }
          }

          const custNoteInList = notesList.find((n) => n.type === "customer");
          const finalCustomerNote = custNoteInList
            ? custNoteInList.text.trim()
            : newNoteClean && pendingType === "customer"
            ? newNoteClean
            : valid.customer_note || "";

          const effectiveRecipientName = valid.different_shipping_recipient
            ? (valid.shipping_recipient_name?.trim() || valid.customer.trim())
            : valid.customer.trim();
          const effectiveShippingPhone = valid.different_shipping_recipient
            ? (valid.shipping_phone?.trim() || valid.phone.trim())
            : valid.phone.trim();

          const updatedOrder: Order = {
            ...order,
            customer: valid.customer.trim(),
            phone: valid.phone,
            alternative_phone: valid.alternative_phone || "",
            shipping_phone: effectiveShippingPhone,
            recipient_name: effectiveRecipientName,
            email: valid.email || "",
            address: {
              ...(order.address || {}),
              division: valid.division || "",
              district: valid.district || "",
              postal_code: valid.postal_code || "",
              address_line: valid.address_line || "",
              recipient_name: effectiveRecipientName,
              phone: effectiveShippingPhone,
            },
            status: valid.status,
            payment: valid.payment,
            fulfillment: valid.fulfillment,
            channel: valid.channel as Order["channel"],
            method: valid.method,
            shipping_total,
            discount_total,
            subtotal,
            grand_total,
            advance_paid: finalAdvancePaid,
            amount_paid: finalAmountPaid,
            customer_note: finalCustomerNote,
            courier_name: valid.courier_name || "",
            cancel_reason: valid.cancel_reason || "",
            is_paused: ["shipped", "delivered", "partially_delivered", "cancelled", "returned"].includes(valid.status)
              ? false
              : Boolean(valid.is_paused),
            sending_date: normalizeSendingDate(valid.sending_date),
            pause_reason: valid.pause_reason ? valid.pause_reason.trim() : null,
            is_urgent: Boolean(valid.is_urgent),
            date: valid.order_date
              ? fromDatetimeLocalString(valid.order_date)
              : (order.date || nowStr),
            total_weight_kg: totalWeightKg,
            items: normalizedItems,
            notes: updatedNotes,
            events: [editEvent, ...(order.events || [])],
            attribution: (() => {
              const cleanChannel = (valid.channel || "").trim();
              const baseAttr = order.attribution || {};
              if (cleanChannel !== "web" && matchedInquiry) {
                const meta = matchedInquiry.metaTracking || {};
                return {
                  ...baseAttr,
                  ...(cleanChannel ? { channel_source: cleanChannel } : {}),
                  inquiry_ref_code: matchedInquiry.refCode,
                  fbp: matchedInquiry.fbp || meta.fbp || baseAttr.fbp || null,
                  fbc: matchedInquiry.fbc || meta.fbc || baseAttr.fbc || null,
                  client_ip: matchedInquiry.clientIp || meta.client_ip_address || baseAttr.client_ip || null,
                  user_agent: meta.client_user_agent || baseAttr.user_agent || null,
                  event_source_url: meta.event_source_url || null,
                  meta_tracking: {
                    ...meta,
                    ...(baseAttr.meta_tracking || {}),
                    fbp: matchedInquiry.fbp || meta.fbp || baseAttr.fbp || null,
                    fbc: matchedInquiry.fbc || meta.fbc || baseAttr.fbc || null,
                    client_ip_address: matchedInquiry.clientIp || meta.client_ip_address || null,
                    matched_ref_code: matchedInquiry.refCode,
                    matched_at: new Date().toISOString(),
                  },
                };
              } else if (cleanChannel !== "web" && refCodeInput.trim()) {
                const cleanRef = extractRefToken(refCodeInput).replace(/^#/, "");
                return {
                  ...baseAttr,
                  ...(cleanChannel ? { channel_source: cleanChannel } : {}),
                  inquiry_ref_code: cleanRef,
                };
              }
              const { inquiry_ref_code: _discard, channel_source: _discardSource, ...restAttr } = baseAttr;
              return {
                ...restAttr,
                ...(cleanChannel ? { channel_source: cleanChannel } : {}),
              };
            })(),
          };

          await onSave(updatedOrder, "edit");
          onOpenChange(false);
        }
      } catch (err: any) {
        console.error("Order submission error:", err);
        if (showToast) {
          showToast(err?.message || "Failed to save order", "destructive");
        }
      } finally {
        setIsSubmitting(false);
      }
    },
  });

  // Sync form values whenever modal opens or active order changes
  React.useEffect(() => {
    if (open) {
      pendingNoteRef.current = { text: "", type: "internal" };
      setEditingNoteId(null);

      if (mode === "edit" && order) {
        const initialList: OrderNote[] = [];
        if (order.customer_note && order.customer_note.trim()) {
          initialList.push({
            id: "customer_note",
            author: order.customer || "Customer",
            text: order.customer_note.trim(),
            type: "customer",
            created_at: order.date || "Order Placed",
          });
        }
        if (order.notes && order.notes.length > 0) {
          order.notes.forEach((n) => {
            if (n.type === "customer" && initialList.some((ex) => ex.type === "customer")) {
              return;
            }
            initialList.push(n);
          });
        }
        setNotesList(initialList);

        const isDiffRecipient = Boolean(
          (order.shipping_phone && order.shipping_phone !== order.phone) ||
          (order.address?.phone && order.address.phone !== order.phone) ||
          (order.address?.recipient_name && order.address.recipient_name !== order.customer) ||
          (order.recipient_name && order.recipient_name !== order.customer)
        );
        const recipientName = order.address?.recipient_name || order.recipient_name || "";
        const shipPhone = order.address?.phone || order.shipping_phone || "";

        form.reset({
          customer: order.customer || "",
          phone: order.phone || "",
          alternative_phone: order.alternative_phone || "",
          different_shipping_recipient: isDiffRecipient,
          shipping_recipient_name: isDiffRecipient ? recipientName : "",
          shipping_phone: isDiffRecipient ? shipPhone : "",
          email: order.email || "",
          division: order.address?.division || "",
          district: order.address?.district || "",
          postal_code: order.address?.postal_code || (order.address as any)?.zip || "",
          address_line: order.address?.address_line || "",
          channel: order.channel || ("" as Order["channel"]),
          method: order.method || "cod",
          status: order.status || "confirmed",
          payment: order.payment || "unpaid",
          fulfillment: order.fulfillment || "unfulfilled",
          shipping_total: order.shipping_total ?? ("" as any),
          discount_total: order.discount_total ?? 0,
          advance_paid: getOrderAdvancePaid(order),
          amount_paid: getOrderAmountPaidAfterDelivery(order),
          customer_note: order.customer_note || "",
          staff_note: "",
          delivery_note: "",
          packaging_note: "",
          courier_name: sanitizeCourierName(order.courier_name),
          cancel_reason: order.cancel_reason || "",
          order_date: toDatetimeLocalString(order.date || new Date()),
          is_paused: Boolean(order.is_paused),
          sending_date: normalizeSendingDate(order.sending_date) || "",
          pause_reason: order.pause_reason || "",
          is_urgent: Boolean(order.is_urgent),
          items: order.items
            ? order.items.map((it) => {
                const unitGrams = resolveOrderItemUnitWeightGrams(it, availableCatalogProducts);
                return {
                  ...it,
                  package_type: it.package_type || detectItemPackageType(it.variant_name),
                  weight_grams: unitGrams > 0 ? unitGrams : it.weight_grams,
                  weight_kg:
                    unitGrams > 0
                      ? Math.round((unitGrams / 1000) * 1000) / 1000
                      : it.weight_kg,
                };
              })
            : [],
        });
      } else {
        setNotesList([]);
        form.reset({
          customer: "",
          phone: initialPhone || "",
          alternative_phone: "",
          different_shipping_recipient: false,
          shipping_recipient_name: "",
          shipping_phone: "",
          email: "",
          division: "",
          district: "",
          postal_code: "",
          address_line: "",
          channel: "" as Order["channel"],
          method: "cod",
          status: defaultStatus || "pending",
          payment: "unpaid",
          fulfillment: "unfulfilled",
          shipping_total: "" as any,
          discount_total: 0,
          advance_paid: 0,
          amount_paid: 0,
          customer_note: "",
          staff_note: "",
          delivery_note: "",
          packaging_note: "",
          courier_name: "",
          cancel_reason: "",
          order_date: toDatetimeLocalString(new Date()),
          is_paused: false,
          sending_date: "",
          pause_reason: "",
          is_urgent: false,
          items: [],
        });
      }
    }
  }, [open, mode, order, defaultStatus, initialPhone, form]);

  const handleAutofillCustomer = React.useCallback(
    (
      customerData: CustomerLookupResult,
      selectedAddress: CustomerSavedAddressOption | null
    ) => {
      const fieldsToValidate: Array<
        "customer" | "alternative_phone" | "email" | "division" | "district" | "postal_code" | "address_line"
      > = [];

      if (customerData.name?.trim()) {
        form.setFieldValue("customer", customerData.name.trim());
        fieldsToValidate.push("customer");
      }

      if (customerData.alternativePhone?.trim()) {
        form.setFieldValue("alternative_phone", customerData.alternativePhone.trim());
        fieldsToValidate.push("alternative_phone");
      }

      if (customerData.email?.trim()) {
        form.setFieldValue("email", customerData.email.trim());
        fieldsToValidate.push("email");
      }

      if (selectedAddress) {
        const resolvedGeo = resolveGeoLocationForOrderForm(
          selectedAddress.division,
          selectedAddress.district,
          geoDivisions,
          geoDistricts
        );

        if (resolvedGeo.division) {
          form.setFieldValue("division", resolvedGeo.division);
          fieldsToValidate.push("division");
        }
        if (resolvedGeo.district) {
          form.setFieldValue("district", resolvedGeo.district);
          fieldsToValidate.push("district");
        }
        if (selectedAddress.postalCode?.trim()) {
          form.setFieldValue("postal_code", selectedAddress.postalCode.trim());
          fieldsToValidate.push("postal_code");
        }
        if (selectedAddress.addressLine?.trim()) {
          form.setFieldValue("address_line", selectedAddress.addressLine.trim());
          fieldsToValidate.push("address_line");
        }
      }

      setTimeout(() => {
        for (const fieldName of fieldsToValidate) {
          try {
            form.validateField(fieldName, "change");
          } catch {
            // Ignore field validation edge cases
          }
        }
      }, 0);

      if (showToast) {
        showToast(
          `Autofilled customer details${customerData.name ? ` for ${customerData.name}` : ""}.`,
          "success"
        );
      }
    },
    [form, geoDivisions, geoDistricts, showToast]
  );

  const handleFindZipWithAi = async () => {
    const addressLine = (form.getFieldValue("address_line") || "").trim();
    const district = (form.getFieldValue("district") || "").trim();
    const division = (form.getFieldValue("division") || "").trim();

    if (addressLine.length + district.length + division.length < 3) {
      const msg = "Enter a delivery address, area, or district first so AI can find the Zip code.";
      setZipLookupError(msg);
      setZipLookupHint(null);
      if (showToast) showToast(msg, "info");
      return;
    }

    setIsLookingUpZip(true);
    setZipLookupError(null);

    try {
      const res = await lookupZipCodeAction({
        addressLine,
        district,
        division,
      });

      if (!res.success || !res.data) {
        const errMsg = res.error || "Could not determine a Zip code for this address.";
        setZipLookupError(errMsg);
        setZipLookupHint(null);
        if (showToast) showToast(errMsg, "destructive");
        return;
      }

      const result = res.data;
      const fieldsToValidate: Array<"division" | "district" | "postal_code"> = [];

      form.setFieldValue("postal_code", result.postalCode);
      fieldsToValidate.push("postal_code");

      const currentDivision = (form.getFieldValue("division") || "").trim();
      const currentDistrict = (form.getFieldValue("district") || "").trim();
      if (!currentDivision || !currentDistrict) {
        const resolvedGeo = resolveGeoLocationForOrderForm(
          result.division,
          result.district,
          geoDivisions,
          geoDistricts
        );
        if (!currentDivision && resolvedGeo.division) {
          form.setFieldValue("division", resolvedGeo.division);
          fieldsToValidate.push("division");
        }
        if (!currentDistrict && resolvedGeo.district) {
          form.setFieldValue("district", resolvedGeo.district);
          fieldsToValidate.push("district");
        }
      }

      setTimeout(() => {
        for (const fieldName of fieldsToValidate) {
          try {
            form.validateField(fieldName, "change");
          } catch {
            // Ignore field validation edge cases
          }
        }
      }, 0);

      setZipLookupHint(result);
      if (showToast) {
        showToast(
          `Zip ${result.postalCode}${result.areaName ? ` (${result.areaName})` : ""} applied.`,
          "success"
        );
      }
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : "Failed to look up Zip code.";
      setZipLookupError(errMsg);
      if (showToast) showToast(errMsg, "destructive");
    } finally {
      setIsLookingUpZip(false);
    }
  };

  // Memoized shallow selectors to prevent unnecessary re-rendering across the form tree
  const partialPaymentSelector = React.useMemo(
    () =>
      createShallowSelector((state: any) => ({
        status: (state.values.status || (mode === "edit" ? "confirmed" : (defaultStatus || "pending"))) as Order["status"],
        payment: (state.values.payment || "unpaid") as Order["payment"],
        items: (state.values.items || []) as OrderItem[],
        shipping_total: (state.values.shipping_total ?? "") as number | "",
        discount_total: (state.values.discount_total ?? 0) as number,
        advance_paid: (state.values.advance_paid ?? 0) as number,
        amount_paid: (state.values.amount_paid ?? 0) as number,
      })),
    [mode, defaultStatus]
  );

  const orderSummarySelector = React.useMemo(
    () =>
      createShallowSelector((state: any) => ({
        status: (state.values.status || (mode === "edit" ? "confirmed" : (defaultStatus || "pending"))) as Order["status"],
        items: (state.values.items || []) as OrderItem[],
        shipping_total: (state.values.shipping_total ?? "") as number | "",
        discount_total: (state.values.discount_total ?? 0) as number,
        payment: (state.values.payment || "unpaid") as Order["payment"],
        advance_paid: (state.values.advance_paid ?? 0) as number,
        amount_paid: (state.values.amount_paid ?? 0) as number,
      })),
    [mode, defaultStatus]
  );

  const footerPayableSelector = React.useMemo(
    () =>
      createShallowSelector((state: any) => ({
        items: (state.values.items || []) as OrderItem[],
        shipping_total: (state.values.shipping_total ?? "") as number | "",
        discount_total: (state.values.discount_total ?? 0) as number,
      })),
    []
  );

  // Open Product Selection Modal
  const handleOpenProductModal = () => {
    setIsProductModalOpen(true);
  };

  // Apply synced cart items from ProductPickerModal back into order form
  const handleApplyModalProducts = (updatedItems: OrderItem[]) => {
    const prevCount = (form.getFieldValue("items") || []).length;
    form.setFieldValue("items", updatedItems);
    try {
      form.validateField("items", "change");
    } catch {
      // Ignore
    }
    if (showToast) {
      showToast(
        prevCount > 0 || updatedItems.length === 0
          ? `Order items updated (${updatedItems.length})`
          : `Added ${updatedItems.length} product(s) to order`,
        "success"
      );
    }
  };

  // Apply AI-extracted picture order details into the manual order creation form
  const handleApplyExtractedOrder = async ({
    extracted,
    onlyFillEmpty,
    itemMergeMode,
  }: ApplyExtractedOrderPayload) => {
      const fieldsToValidate = new Set<
        | "customer"
        | "phone"
        | "alternative_phone"
        | "email"
        | "different_shipping_recipient"
        | "shipping_recipient_name"
        | "shipping_phone"
        | "division"
        | "district"
        | "postal_code"
        | "address_line"
        | "channel"
        | "method"
        | "payment"
        | "shipping_total"
        | "discount_total"
        | "advance_paid"
        | "courier_name"
        | "customer_note"
        | "delivery_note"
        | "items"
      >();

      const setTextIfAllowed = (
        fieldName:
          | "customer"
          | "phone"
          | "alternative_phone"
          | "email"
          | "shipping_recipient_name"
          | "shipping_phone"
          | "postal_code"
          | "address_line"
          | "courier_name"
          | "customer_note"
          | "delivery_note",
        nextVal: string
      ) => {
        const clean = nextVal.trim();
        if (!clean) return;
        const current = String(form.getFieldValue(fieldName) || "").trim();
        if (onlyFillEmpty && current) return;
        form.setFieldValue(fieldName, clean);
        fieldsToValidate.add(fieldName);
      };

      setTextIfAllowed("customer", extracted.customerName);
      setTextIfAllowed("phone", extracted.phone);
      setTextIfAllowed("alternative_phone", extracted.alternativePhone);
      setTextIfAllowed("email", extracted.email);
      setTextIfAllowed("postal_code", extracted.postalCode);
      setTextIfAllowed("address_line", extracted.addressLine);
      setTextIfAllowed("courier_name", extracted.courierName);
      setTextIfAllowed("delivery_note", extracted.deliveryNote);

      const resolvedGeo = resolveGeoLocationForOrderForm(
        extracted.division,
        extracted.district,
        geoDivisions,
        geoDistricts
      );

      const currentDiv = String(form.getFieldValue("division") || "").trim();
      if (resolvedGeo.division && (!onlyFillEmpty || !currentDiv)) {
        form.setFieldValue("division", resolvedGeo.division);
        fieldsToValidate.add("division");
      }

      const currentDist = String(form.getFieldValue("district") || "").trim();
      if (resolvedGeo.district && (!onlyFillEmpty || !currentDist)) {
        form.setFieldValue("district", resolvedGeo.district);
        fieldsToValidate.add("district");
      }

      if (extracted.differentShippingRecipient) {
        const curDiff = Boolean(form.getFieldValue("different_shipping_recipient"));
        if (!onlyFillEmpty || !curDiff) {
          form.setFieldValue("different_shipping_recipient", true);
          fieldsToValidate.add("different_shipping_recipient");
          setTextIfAllowed("shipping_recipient_name", extracted.shippingRecipientName);
          setTextIfAllowed("shipping_phone", extracted.shippingPhone);
        }
      }

      if (extracted.channel) {
        const curChan = String(form.getFieldValue("channel") || "").trim();
        if (!onlyFillEmpty || !curChan) {
          form.setFieldValue("channel", extracted.channel as Order["channel"]);
          fieldsToValidate.add("channel");
        }
      }

      if (extracted.method) {
        const curMethod = String(form.getFieldValue("method") || "cod").trim();
        if (!onlyFillEmpty || curMethod === "cod" || !curMethod) {
          form.setFieldValue("method", extracted.method as Order["method"]);
          fieldsToValidate.add("method");
        }
      }

      if (extracted.shippingTotal !== null) {
        const curShipping = form.getFieldValue("shipping_total") as unknown;
        const isShippingBlank =
          curShipping === "" || curShipping === null || curShipping === undefined;
        if (!onlyFillEmpty || isShippingBlank) {
          form.setFieldValue("shipping_total", extracted.shippingTotal);
          fieldsToValidate.add("shipping_total");
        }
      }

      if (extracted.discountTotal !== null) {
        const curDiscount = Number(form.getFieldValue("discount_total") || 0);
        if (!onlyFillEmpty || curDiscount === 0) {
          form.setFieldValue("discount_total", extracted.discountTotal);
          fieldsToValidate.add("discount_total");
        }
      }

      // Build matched catalog OrderItems
      const existingItems = (form.getFieldValue("items") || []) as OrderItem[];
      const matchedEntries: PickerCartEntry[] = [];

      extracted.items.forEach((item, idx) => {
        if (!item.matchedSku && !item.matchedVariantId) return;
        const prod = availableCatalogProducts.find(
          (p) =>
            (item.matchedVariantId && p.variant_id === item.matchedVariantId) ||
            p.sku.toLowerCase() === item.matchedSku.toLowerCase()
        );
        if (!prod) return;

        matchedEntries.push({
          key: `${prod.sku}::ai::${idx}`,
          sku: prod.sku,
          variant_id: prod.variant_id,
          product_id: prod.product_id,
          product_name: prod.product_name,
          product_name_bn: prod.product_name_bn ?? null,
          variant_name: prod.variant_name,
          variant_name_bn: prod.variant_name_bn ?? null,
          category: prod.category,
          image: prod.image,
          pack_type: prod.pack_type,
          package_type: inferPackageType(prod.pack_type, prod.variant_name),
          catalog_unit_price: prod.unit_price,
          unit_price: Math.max(0, Number(item.unitPrice) || prod.unit_price),
          quantity: Math.max(1, Math.round(Number(item.quantity) || 1)),
          is_combo: prod.is_combo,
          weight_grams: prod.weight_grams ?? null,
          weight_kg:
            typeof prod.weight_grams === "number" && prod.weight_grams > 0
              ? prod.weight_grams / 1000
              : null,
          in_catalog: true,
        });
      });

      let nextItems = existingItems;
      if (matchedEntries.length > 0) {
        const builtItems = buildOrderItemsFromCartEntries(matchedEntries, "ai-item");
        if (itemMergeMode === "replace" || existingItems.length === 0) {
          nextItems = builtItems;
        } else {
          const merged = existingItems.map((it) => ({ ...it }));
          for (const incoming of builtItems) {
            const matchIdx = merged.findIndex(
              (ex) =>
                ex.sku === incoming.sku && ex.unit_price === incoming.unit_price
            );
            if (matchIdx !== -1) {
              const nextQty = merged[matchIdx].quantity + incoming.quantity;
              merged[matchIdx] = {
                ...merged[matchIdx],
                quantity: nextQty,
                line_total: nextQty * merged[matchIdx].unit_price,
              };
            } else {
              merged.push(incoming);
            }
          }
          nextItems = merged;
        }
        form.setFieldValue("items", nextItems);
        fieldsToValidate.add("items");
      }

      // Apply advance payment & sync payment status
      if (extracted.advancePaid !== null && extracted.advancePaid > 0) {
        const curAdvance = Number(form.getFieldValue("advance_paid") || 0);
        if (!onlyFillEmpty || curAdvance === 0) {
          const subtotal = nextItems.reduce((sum, it) => sum + it.line_total, 0);
          const shipping = Number(form.getFieldValue("shipping_total") || 0) || 0;
          const discount = Number(form.getFieldValue("discount_total") || 0) || 0;
          const projectedTotal = Math.max(0, subtotal - discount + shipping);

          form.setFieldValue("advance_paid", extracted.advancePaid);
          form.setFieldValue("amount_paid", 0);
          fieldsToValidate.add("advance_paid");

          if (projectedTotal > 0 && extracted.advancePaid >= projectedTotal) {
            form.setFieldValue("payment", "paid");
          } else {
            form.setFieldValue("payment", "partially_paid");
          }
          fieldsToValidate.add("payment");
        }
      }

      // Notes
      if (extracted.customerNote.trim()) {
        const curCustNote = String(form.getFieldValue("customer_note") || "").trim();
        if (!onlyFillEmpty || !curCustNote) {
          form.setFieldValue("customer_note", extracted.customerNote.trim());
          fieldsToValidate.add("customer_note");
        }
      }

      const nowIso = new Date().toISOString();
      const extraNotesToAdd: OrderNote[] = [];
      if (extracted.packagingNote.trim()) {
        extraNotesToAdd.push({
          id: `note-ai-pack-${Date.now()}`,
          author: "AI Picture Extractor",
          text: extracted.packagingNote.trim(),
          type: "packaging",
          created_at: nowIso,
        });
      }
      if (extracted.staffNote.trim()) {
        extraNotesToAdd.push({
          id: `note-ai-staff-${Date.now() + 1}`,
          author: "AI Picture Extractor",
          text: extracted.staffNote.trim(),
          type: "internal",
          created_at: nowIso,
        });
      }
      if (extraNotesToAdd.length > 0) {
        setNotesList((prev) => {
          const filtered = extraNotesToAdd.filter(
            (n) =>
              !prev.some(
                (ex) =>
                  ex.type === n.type &&
                  ex.text.trim().toLowerCase() === n.text.trim().toLowerCase()
              )
          );
          return filtered.length > 0 ? [...filtered, ...prev] : prev;
        });
      }

      // Reference code & optional auto-link
      if (extracted.refCode) {
        const curRef = refCodeInput.trim();
        if (!onlyFillEmpty || !curRef) {
          const cleanRef = extractRefToken(extracted.refCode) || extracted.refCode;
          setRefCodeInput(`#${cleanRef}`);
          try {
            const res = await searchInquiryByRefCodeAction(cleanRef);
            if (res.ok && res.data) {
              setMatchedInquiry(res.data);
              setRefCodeInput(`#${res.data.refCode}`);
            }
          } catch {
            // Non-blocking: refCode text is still populated
          }
        }
      }

      setTimeout(() => {
        for (const fieldName of fieldsToValidate) {
          try {
            form.validateField(fieldName, "change");
          } catch {
            // Ignore field validation edge cases
          }
        }
      }, 0);

      if (showToast) {
        showToast(
          `Applied AI-extracted details${matchedEntries.length > 0 ? ` (${matchedEntries.length} item${matchedEntries.length > 1 ? "s" : ""})` : ""}. Please review before placing the order.`,
          "success"
        );
      }
  };

  // Line item helpers
  const handleUpdateItemQty = (itemId: string, newQty: number) => {
    if (newQty < 1) return;
    const current = form.getFieldValue("items") || [];
    form.setFieldValue(
      "items",
      current.map((it) =>
        it.id === itemId
          ? { ...it, quantity: newQty, line_total: newQty * it.unit_price }
          : it
      )
    );
  };

  const handleUpdateItemPrice = (itemId: string, newPrice: number) => {
    const price = Math.max(0, newPrice);
    const current = form.getFieldValue("items") || [];
    form.setFieldValue(
      "items",
      current.map((it) =>
        it.id === itemId
          ? { ...it, unit_price: price, line_total: it.quantity * price }
          : it
      )
    );
  };

  const handleUpdateItemPackageType = (itemId: string, newPackageType: string) => {
    const current = form.getFieldValue("items") || [];
    form.setFieldValue(
      "items",
      current.map((it) => {
        if (it.id !== itemId) return it;
        let newVariantName = it.variant_name || "";
        if (/(jar|foil|bottle|box|pouch|drum|pail|jerrycan|tote|bag)/i.test(newVariantName)) {
          newVariantName = newVariantName.replace(
            /(glass jar|plastic jar|jar|foil pack|vacuum pouch|pouch|foil|plastic bottle|glass bottle|bottle|box|pail|drum|jerrycan|ibc tote|tote)/gi,
            newPackageType
          );
        } else {
          newVariantName = newVariantName ? `${newVariantName} (${newPackageType})` : newPackageType;
        }
        return {
          ...it,
          package_type: newPackageType,
          variant_name: newVariantName,
        };
      })
    );
  };

  const handleRemoveItem = (itemId: string) => {
    const current = form.getFieldValue("items") || [];
    form.setFieldValue(
      "items",
      current.filter((it) => it.id !== itemId)
    );
  };

  return (
    <>
      {/* UNIFIED ORDER FORM DIALOG (CREATE & EDIT) */}
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          id={mode === "edit" ? "dialog-content-edit-order" : "dialog-content-create-order"}
          className="w-[96vw] sm:w-[94vw] md:w-[92vw] lg:w-[90vw] xl:w-[86vw] max-w-7xl h-[96vh] max-h-[96vh] p-0 gap-0 overflow-hidden flex flex-col"
          mobileClassName="h-[92dvh] max-h-[92dvh] p-0"
        >
          <DialogHeader className="px-4 pt-3 pb-3 sm:px-6 sm:pt-5 sm:pb-3.5 lg:px-8 border-b shrink-0 bg-card text-left">
            <DialogTitle className="flex items-center gap-2 text-base sm:text-xl pr-8 sm:pr-10">
              {mode === "edit" ? (
                <>
                  <Edit className="h-4 w-4 sm:h-5 sm:w-5 text-amber-600 shrink-0" />
                  <span className="truncate">Edit Order {order?.id}</span>
                </>
              ) : (
                <>
                  <Plus className="h-4 w-4 sm:h-5 sm:w-5 text-amber-600 shrink-0" />
                  <span>Create Manual Order</span>
                </>
              )}
            </DialogTitle>
            <DialogDescription className="text-xs sm:text-sm">
              {mode === "edit"
                ? "Update customer contact info, shipping destination, payment, status, and purchased product quantities."
                : "Create a new order for phone, WhatsApp, or walk-in depot purchases."}
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              e.stopPropagation();
              form.handleSubmit();
            }}
            className="flex-1 min-h-0 flex flex-col overflow-hidden"
          >
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 lg:px-8 py-4 sm:py-5 space-y-4 sm:space-y-6">
              {/* Top Action & Date Row (inside scrollable area) */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                {mode === "create" && (
                  <Button
                    id="btn-fill-order-from-picture-ai"
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setIsAiExtractOpen(true)}
                    className="h-9 sm:h-8 gap-1.5 text-xs border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300 hover:bg-amber-500/20 cursor-pointer"
                  >
                    <Sparkles
                      aria-hidden="true"
                      className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400"
                    />
                    Fill with AI (Text / Picture)
                  </Button>
                )}
                <form.Subscribe selector={(state) => state.values.order_date}>
                  {(currentOrderDate) => {
                    const displayDate = currentOrderDate
                      ? new Date(currentOrderDate)
                      : (order?.date ? new Date(order.date) : new Date());
                    return (
                      <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-muted/60 border text-[11px] sm:text-sm text-muted-foreground font-medium w-fit max-w-full ml-auto">
                        <Calendar className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-amber-600 shrink-0" />
                        <span className="text-muted-foreground">{mode === "edit" ? "Order Placed:" : "Order Date:"}</span>
                        <span className="text-foreground font-semibold truncate">
                          {formatDateTime(displayDate)}
                        </span>
                      </div>
                    );
                  }}
                </form.Subscribe>
              </div>

              {/* 1. CUSTOMER INFORMATION & DELIVERY ADDRESS (Combined Section) */}
              <div className="p-3.5 sm:p-5 rounded-xl bg-card border shadow-xs space-y-4">
                <div className="flex items-center justify-between border-b pb-2.5">
                  <div className="flex items-center gap-2">
                    <div className="p-1.5 rounded-lg bg-amber-500/10 text-amber-600">
                      <User className="h-4 w-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-foreground">Customer & Destination Details</h3>
                      <p className="text-[11px] text-muted-foreground">
                        Customer contact details and delivery destination address
                      </p>
                    </div>
                  </div>
                  <span className="text-[11px] font-mono text-muted-foreground hidden sm:flex items-center gap-1">
                    <Database className="h-3 w-3 text-emerald-600" />
                    {geoDivisions.length} Divisions • {geoDistricts.length} Districts (DB)
                  </span>
                </div>

                {/* Web / WhatsApp Reference Code Banner (Hidden for Order Channel = web) */}
                <form.Subscribe selector={(state) => state.values.channel}>
                  {(currentChannel) => {
                    if (currentChannel === "web") return null;

                    return (
                      <div className="p-3 bg-muted/40 rounded-lg border border-dashed border-border/80 space-y-2">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-2">
                          <Label htmlFor="order_form_reference_id" className="text-xs font-medium flex items-center gap-1.5 text-foreground">
                            <Link2 className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                            <span>Web / WhatsApp Reference ID (ওয়েব সেশন রেফারেন্স)</span>
                          </Label>
                          {matchedInquiry ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono bg-emerald-500/10 text-emerald-600 border border-emerald-300 w-fit shrink-0">
                              <Check className="h-2.5 w-2.5" />
                              Linked: #{matchedInquiry.refCode}
                            </span>
                          ) : (
                            <span className="text-[11px] text-muted-foreground leading-snug">
                              Links customer&apos;s website visit, ad click &amp; Meta ad cookies (_fbp/_fbc)
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          <Input
                            id="order_form_reference_id"
                            placeholder="e.g. #W-7391 or paste WhatsApp msg"
                            value={refCodeInput}
                            onChange={(e) => setRefCodeInput(e.target.value)}
                            className="h-8 text-xs font-mono bg-background min-w-0 flex-1"
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                handleRefCodeLookup();
                              }
                            }}
                          />
                          <Button
                            type="button"
                            size="sm"
                            variant={matchedInquiry ? "secondary" : "outline"}
                            onClick={handleRefCodeLookup}
                            disabled={isSearchingRefCode || !refCodeInput.trim()}
                            className="h-8 px-3 text-xs gap-1.5 shrink-0"
                          >
                            {isSearchingRefCode ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Link2 className="h-3 w-3" />
                            )}
                            {matchedInquiry ? "Linked" : "Link Ref"}
                          </Button>
                          {matchedInquiry && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setMatchedInquiry(null);
                                setRefCodeInput("");
                              }}
                              className="h-8 px-2 text-xs text-muted-foreground hover:text-destructive"
                              title="Clear linked session"
                            >
                              <Trash2 className="h-3 w-3" />
                            </Button>
                          )}
                        </div>

                        {matchedInquiry && (
                          <div className="text-[11px] text-emerald-700 dark:text-emerald-400 bg-emerald-500/5 p-2 rounded border border-emerald-500/20 flex flex-wrap items-center justify-between gap-2">
                            <span>
                              ✓ Origin: <strong>{matchedInquiry.channel.toUpperCase()}</strong> | 
                              Meta Tracking: <strong>{matchedInquiry.hasMetaTracking ? "Ad Click / Cookies Attached" : "Direct Web Traffic"}</strong>
                            </span>
                            <span className="text-muted-foreground font-mono text-[10px]">
                              Session: {new Date(matchedInquiry.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  }}
                </form.Subscribe>

                {/* Row 1: Customer Name & Contact Phone Numbers */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <form.Field
                    name="customer"
                    validators={{
                      onChangeListenTo: ["status"],
                      onBlurListenTo: ["status"],
                      onChange: ({ value }) => {
                        const status = form.getFieldValue("status");
                        const trimmed = (value || "").trim();
                        if (!isFieldRequiredForStatus("customer", status) && !trimmed) return undefined;
                        return validateWithZod(orderCustomerSchema)({ value: trimmed });
                      },
                      onBlur: ({ value }) => {
                        const status = form.getFieldValue("status");
                        const trimmed = (value || "").trim();
                        if (!isFieldRequiredForStatus("customer", status) && !trimmed) return undefined;
                        return validateWithZod(orderCustomerSchema)({ value: trimmed });
                      },
                      onSubmit: ({ value }) => {
                        const status = form.getFieldValue("status");
                        const trimmed = (value || "").trim();
                        if (!isFieldRequiredForStatus("customer", status) && !trimmed) return undefined;
                        return validateWithZod(orderCustomerSchema)({ value: trimmed });
                      },
                    }}
                  >
                    {(field) => (
                      <FormFieldItem>
                        <form.Subscribe selector={(state) => state.values.status}>
                          {(currentStatus) => (
                            <FormFieldLabel
                              htmlFor="order_form_customer_name"
                              required={isFieldRequiredForStatus("customer", currentStatus)}
                            >
                              Customer Name
                            </FormFieldLabel>
                          )}
                        </form.Subscribe>
                        <Input
                          id="order_form_customer_name"
                          value={field.state.value}
                          onChange={(e) => field.handleChange(e.target.value)}
                          onBlur={field.handleBlur}
                          placeholder="e.g. Modern Bakery Ltd / Rahim Ahmed"
                        />
                        <FormFieldError errors={field.state.meta.errors} />
                      </FormFieldItem>
                    )}
                  </form.Field>

                  <form.Field
                    name="phone"
                    validators={{
                      onChangeListenTo: ["status"],
                      onBlurListenTo: ["status"],
                      onChange: ({ value }) => {
                        const status = form.getFieldValue("status");
                        const cleaned = (value || "").replace(/[\s-]/g, "");
                        if (!isFieldRequiredForStatus("phone", status) && !cleaned) return undefined;
                        return validateWithZod(orderPhoneSchema)({ value: cleaned });
                      },
                      onBlur: ({ value }) => {
                        const status = form.getFieldValue("status");
                        const cleaned = (value || "").replace(/[\s-]/g, "");
                        if (!isFieldRequiredForStatus("phone", status) && !cleaned) return undefined;
                        return validateWithZod(orderPhoneSchema)({ value: cleaned });
                      },
                      onSubmit: ({ value }) => {
                        const status = form.getFieldValue("status");
                        const cleaned = (value || "").replace(/[\s-]/g, "");
                        if (!isFieldRequiredForStatus("phone", status) && !cleaned) return undefined;
                        return validateWithZod(orderPhoneSchema)({ value: cleaned });
                      },
                    }}
                  >
                    {(field) => (
                      <FormFieldItem>
                        <form.Subscribe selector={(state) => state.values.status}>
                          {(currentStatus) => (
                            <FormFieldLabel
                              htmlFor="order_form_customer_phone"
                              required={isFieldRequiredForStatus("phone", currentStatus)}
                            >
                              Phone Number
                            </FormFieldLabel>
                          )}
                        </form.Subscribe>
                        <Input
                          id="order_form_customer_phone"
                          value={field.state.value}
                          onChange={(e) => field.handleChange(e.target.value)}
                          onBlur={field.handleBlur}
                          placeholder="+88017XXXXXXXX"
                        />
                        <FormFieldError errors={field.state.meta.errors} />
                        {/* Steadfast Delivery Record below customer phone */}
                        <SteadfastDeliveryRecordBadge phone={field.state.value} variant="inline" />
                      </FormFieldItem>
                    )}
                  </form.Field>

                  <form.Field
                    name="alternative_phone"
                    validators={{
                      onChangeListenTo: ["phone"],
                      onBlurListenTo: ["phone"],
                      onChange: ({ value }) => {
                        const cleaned = (value || "").replace(/[\s-]/g, "");
                        if (!cleaned) return undefined;
                        const phone = form.getFieldValue("phone");
                        const cleanPhone = (phone || "").replace(/[\s-]/g, "");
                        if (cleanPhone && cleaned === cleanPhone) {
                          return "Alternative phone cannot be identical to primary phone";
                        }
                        return validateWithZod(orderAlternativePhoneSchema)({ value: cleaned });
                      },
                      onBlur: ({ value }) => {
                        const cleaned = (value || "").replace(/[\s-]/g, "");
                        if (!cleaned) return undefined;
                        const phone = form.getFieldValue("phone");
                        const cleanPhone = (phone || "").replace(/[\s-]/g, "");
                        if (cleanPhone && cleaned === cleanPhone) {
                          return "Alternative phone cannot be identical to primary phone";
                        }
                        return validateWithZod(orderAlternativePhoneSchema)({ value: cleaned });
                      },
                      onSubmit: ({ value }) => {
                        const cleaned = (value || "").replace(/[\s-]/g, "");
                        if (!cleaned) return undefined;
                        const phone = form.getFieldValue("phone");
                        const cleanPhone = (phone || "").replace(/[\s-]/g, "");
                        if (cleanPhone && cleaned === cleanPhone) {
                          return "Alternative phone cannot be identical to primary phone";
                        }
                        return validateWithZod(orderAlternativePhoneSchema)({ value: cleaned });
                      },
                    }}
                  >
                    {(field) => (
                      <FormFieldItem>
                        <FormFieldLabel htmlFor="order_form_alternative_phone">
                          Alternative Phone (Optional)
                        </FormFieldLabel>
                        <Input
                          id="order_form_alternative_phone"
                          value={field.state.value}
                          onChange={(e) => field.handleChange(e.target.value)}
                          onBlur={field.handleBlur}
                          placeholder="+88018XXXXXXXX"
                        />
                        <FormFieldError errors={field.state.meta.errors} />
                        {/* Steadfast Delivery Record below alternative phone */}
                        <SteadfastDeliveryRecordBadge phone={field.state.value} variant="inline" />
                      </FormFieldItem>
                    )}
                  </form.Field>
                </div>

                {mode === "create" && (
                  <form.Subscribe selector={(state) => state.values.phone}>
                    {(currentPhone) => (
                      <CustomerPhoneLookupCard
                        phone={currentPhone}
                        initialPhone={initialPhone}
                        geoDivisions={geoDivisions}
                        geoDistricts={geoDistricts}
                        onAutofill={handleAutofillCustomer}
                      />
                    )}
                  </form.Subscribe>
                )}

                {/* Row 3: Geo Division & District & Zip Code */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <form.Field
                    name="division"
                    validators={{
                      onChangeListenTo: ["status"],
                      onBlurListenTo: ["status"],
                      onChange: ({ value }) => {
                        const status = form.getFieldValue("status");
                        const trimmed = (value || "").trim();
                        if (!isFieldRequiredForStatus("division", status) && !trimmed) return undefined;
                        return validateWithZod(orderDivisionSchema)({ value });
                      },
                      onBlur: ({ value }) => {
                        const status = form.getFieldValue("status");
                        const trimmed = (value || "").trim();
                        if (!isFieldRequiredForStatus("division", status) && !trimmed) return undefined;
                        return validateWithZod(orderDivisionSchema)({ value });
                      },
                      onSubmit: ({ value }) => {
                        const status = form.getFieldValue("status");
                        const trimmed = (value || "").trim();
                        if (!isFieldRequiredForStatus("division", status) && !trimmed) return undefined;
                        return validateWithZod(orderDivisionSchema)({ value });
                      },
                    }}
                  >
                    {(field) => (
                      <FormFieldItem>
                        <form.Subscribe selector={(state) => state.values.status}>
                          {(currentStatus) => (
                            <FormFieldLabel
                              htmlFor="order_form_division"
                              required={isFieldRequiredForStatus("division", currentStatus)}
                            >
                              Division
                            </FormFieldLabel>
                          )}
                        </form.Subscribe>
                        <Select
                          value={field.state.value || "none"}
                          onValueChange={(newDiv) => {
                            const val = !newDiv || newDiv === "none" ? "" : newDiv;
                            field.handleChange(val);
                            form.setFieldValue("district", "");
                          }}
                        >
                          <SelectTrigger id="order_form_division" className="w-full h-9 text-xs bg-background">
                            <SelectValue placeholder="Select Division" />
                          </SelectTrigger>
                          <SelectContent className="z-[70]">
                            <SelectItem value="none">Select Division</SelectItem>
                            {geoDivisions.map((div) => (
                              <SelectItem key={div.id} value={div.name}>
                                {div.name} {div.name_bn ? `(${div.name_bn})` : ""}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FormFieldError errors={field.state.meta.errors} />
                      </FormFieldItem>
                    )}
                  </form.Field>

                  <form.Field
                    name="district"
                    validators={{
                      onChangeListenTo: ["status"],
                      onBlurListenTo: ["status"],
                      onChange: ({ value }) => {
                        const status = form.getFieldValue("status");
                        const trimmed = (value || "").trim();
                        if (!isFieldRequiredForStatus("district", status) && !trimmed) return undefined;
                        return validateWithZod(orderDistrictSchema)({ value });
                      },
                      onBlur: ({ value }) => {
                        const status = form.getFieldValue("status");
                        const trimmed = (value || "").trim();
                        if (!isFieldRequiredForStatus("district", status) && !trimmed) return undefined;
                        return validateWithZod(orderDistrictSchema)({ value });
                      },
                      onSubmit: ({ value }) => {
                        const status = form.getFieldValue("status");
                        const trimmed = (value || "").trim();
                        if (!isFieldRequiredForStatus("district", status) && !trimmed) return undefined;
                        return validateWithZod(orderDistrictSchema)({ value });
                      },
                    }}
                  >
                    {(field) => {
                      const currentDivName = form.getFieldValue("division") || "";
                      const currentDivObj = currentDivName
                        ? geoDivisions.find(
                          (d) => d.name.toLowerCase() === currentDivName.toLowerCase()
                        )
                        : undefined;

                      return (
                        <FormFieldItem className="flex flex-col">
                          <form.Subscribe selector={(state) => state.values.status}>
                            {(currentStatus) => (
                              <FormFieldLabel
                                htmlFor="order_form_district"
                                required={isFieldRequiredForStatus("district", currentStatus)}
                              >
                                District
                              </FormFieldLabel>
                            )}
                          </form.Subscribe>
                          <DistrictCombobox
                            id="order_form_district"
                            value={field.state.value}
                            onChange={(val) => {
                              field.handleChange(val);
                            }}
                            onBlur={field.handleBlur}
                            divisionId={currentDivObj?.id}
                            divisionName={currentDivName}
                            districts={geoDistricts}
                            onAddCustomDistrict={(customName) => {
                              if (
                                setGeoDistricts &&
                                !geoDistricts.some(
                                  (d) => d.name.toLowerCase() === customName.toLowerCase()
                                )
                              ) {
                                setGeoDistricts((prev) => [
                                  ...prev,
                                  {
                                    id: Date.now(),
                                    division_id: currentDivObj?.id || 1,
                                    name: customName,
                                    name_bn: customName,
                                  },
                                ]);
                              }
                              if (showToast) {
                                showToast(`Custom district "${customName}" selected`, "success");
                              }
                            }}
                          />
                          <FormFieldError errors={field.state.meta.errors} />
                        </FormFieldItem>
                      );
                    }}
                  </form.Field>

                  <form.Field
                    name="postal_code"
                    validators={{
                      onChangeListenTo: ["status"],
                      onBlurListenTo: ["status"],
                      onChange: ({ value }) => {
                        const status = form.getFieldValue("status");
                        const trimmed = (value || "").trim();
                        if (!isFieldRequiredForStatus("postal_code", status) && !trimmed) return undefined;
                        if (isFieldRequiredForStatus("postal_code", status) && !trimmed) {
                          return "Zip code is required";
                        }
                        return validateWithZod(orderPostalCodeSchema)({ value });
                      },
                      onBlur: ({ value }) => {
                        const status = form.getFieldValue("status");
                        const trimmed = (value || "").trim();
                        if (!isFieldRequiredForStatus("postal_code", status) && !trimmed) return undefined;
                        if (isFieldRequiredForStatus("postal_code", status) && !trimmed) {
                          return "Zip code is required";
                        }
                        return validateWithZod(orderPostalCodeSchema)({ value });
                      },
                      onSubmit: ({ value }) => {
                        const status = form.getFieldValue("status");
                        const trimmed = (value || "").trim();
                        if (!isFieldRequiredForStatus("postal_code", status) && !trimmed) return undefined;
                        if (isFieldRequiredForStatus("postal_code", status) && !trimmed) {
                          return "Zip code is required";
                        }
                        return validateWithZod(orderPostalCodeSchema)({ value });
                      },
                    }}
                  >
                    {(field) => (
                      <FormFieldItem className="flex flex-col">
                        <form.Subscribe selector={(state) => state.values.status}>
                          {(currentStatus) => (
                            <FormFieldLabel
                              htmlFor="order_form_postal_code"
                              required={isFieldRequiredForStatus("postal_code", currentStatus)}
                            >
                              Zip Code
                            </FormFieldLabel>
                          )}
                        </form.Subscribe>
                        <div className="flex items-center gap-1.5">
                          <Input
                            id="order_form_postal_code"
                            name={field.name}
                            value={field.state.value}
                            onChange={(e) => {
                              field.handleChange(e.target.value);
                              if (zipLookupError) setZipLookupError(null);
                            }}
                            onBlur={field.handleBlur}
                            placeholder="e.g. 1205"
                            maxLength={4}
                            className="h-9 text-xs bg-background min-w-0 flex-1"
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={handleFindZipWithAi}
                            disabled={isLookingUpZip}
                            title="Find 4-digit Bangladesh Zip code from delivery address using Gemini AI"
                            className="h-9 px-2.5 shrink-0 text-xs border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 cursor-pointer"
                          >
                            {isLookingUpZip ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Sparkles className="h-3.5 w-3.5 mr-1" />
                            )}
                            <span>{isLookingUpZip ? "Finding..." : "Find Zip"}</span>
                          </Button>
                        </div>
                        <FormFieldError errors={field.state.meta.errors} />
                      </FormFieldItem>
                    )}
                  </form.Field>
                </div>

                {(zipLookupHint || zipLookupError) && (
                  <div
                    className={cn(
                      "rounded-lg border px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2",
                      zipLookupError
                        ? "border-destructive/40 bg-destructive/10 text-destructive"
                        : "border-amber-500/30 bg-amber-500/5 text-foreground"
                    )}
                  >
                    {zipLookupError ? (
                      <div className="flex items-center justify-between gap-2 w-full">
                        <span>{zipLookupError}</span>
                        <button
                          type="button"
                          onClick={() => setZipLookupError(null)}
                          className="text-[11px] underline shrink-0 cursor-pointer"
                        >
                          Dismiss
                        </button>
                      </div>
                    ) : zipLookupHint ? (
                      <>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Sparkles className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                          <span className="font-medium">
                            {zipLookupHint.areaName || "Matched area"} ({zipLookupHint.postalCode})
                          </span>
                          <Badge
                            variant="outline"
                            className="text-[10px] capitalize h-4 px-1.5"
                          >
                            {zipLookupHint.confidence} confidence
                          </Badge>
                        </div>
                        {zipLookupHint.alternatives.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] text-muted-foreground">
                              Alternatives:
                            </span>
                            {zipLookupHint.alternatives.map((alt) => (
                              <button
                                key={alt.postalCode}
                                type="button"
                                onClick={() => {
                                  form.setFieldValue("postal_code", alt.postalCode);
                                  setTimeout(() => {
                                    try {
                                      form.validateField("postal_code", "change");
                                    } catch {
                                      // Ignore field validation edge cases
                                    }
                                  }, 0);
                                  if (showToast) {
                                    showToast(
                                      `Switched Zip to ${alt.postalCode} (${alt.areaName}).`,
                                      "success"
                                    );
                                  }
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 text-[11px] font-medium hover:border-amber-500/50 hover:bg-amber-500/10 transition-colors cursor-pointer"
                              >
                                <span className="font-mono font-semibold">
                                  {alt.postalCode}
                                </span>
                                <span className="text-muted-foreground">
                                  · {alt.areaName}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </>
                    ) : null}
                  </div>
                )}

                {/* Row 4: Street / Delivery Address Line (Full width) */}
                <form.Field
                  name="address_line"
                  validators={{
                    onChangeListenTo: ["status"],
                    onBlurListenTo: ["status"],
                    onChange: ({ value }) => {
                      const status = form.getFieldValue("status");
                      const trimmed = (value || "").trim();
                      if (!isFieldRequiredForStatus("address_line", status) && !trimmed) return undefined;
                      return validateWithZod(orderAddressLineSchema)({ value: trimmed });
                    },
                    onBlur: ({ value }) => {
                      const status = form.getFieldValue("status");
                      const trimmed = (value || "").trim();
                      if (!isFieldRequiredForStatus("address_line", status) && !trimmed) return undefined;
                      return validateWithZod(orderAddressLineSchema)({ value: trimmed });
                    },
                    onSubmit: ({ value }) => {
                      const status = form.getFieldValue("status");
                      const trimmed = (value || "").trim();
                      if (!isFieldRequiredForStatus("address_line", status) && !trimmed) return undefined;
                      return validateWithZod(orderAddressLineSchema)({ value: trimmed });
                    },
                  }}
                >
                  {(field) => (
                    <FormFieldItem>
                      <form.Subscribe selector={(state) => state.values.status}>
                        {(currentStatus) => (
                          <FormFieldLabel
                            htmlFor="order_form_address_line"
                            required={isFieldRequiredForStatus("address_line", currentStatus)}
                          >
                            Delivery Address Line
                          </FormFieldLabel>
                        )}
                      </form.Subscribe>
                      <Input
                        id="order_form_address_line"
                        placeholder="House/Plot, Road number, Area, Ward or Landmark"
                        value={field.state.value}
                        onChange={(e) => field.handleChange(e.target.value)}
                        onBlur={field.handleBlur}
                      />
                      <FormFieldError errors={field.state.meta.errors} />
                    </FormFieldItem>
                  )}
                </form.Field>

                {/* Ship to different recipient toggle & fields */}
                <div className="pt-3 border-t border-border/70">
                  <form.Field name="different_shipping_recipient">
                    {(field) => (
                      <div className="space-y-3">
                        <label
                          htmlFor="order_form_different_recipient"
                          className="flex items-center gap-2.5 cursor-pointer text-xs sm:text-sm font-medium text-foreground select-none hover:text-foreground/80 transition-colors"
                        >
                          <Checkbox
                            id="order_form_different_recipient"
                            checked={Boolean(field.state.value)}
                            onCheckedChange={(checked) => field.handleChange(Boolean(checked))}
                          />
                          <span className="flex flex-wrap items-center gap-1.5">
                            <span>Ship to another recipient / different person</span>
                            <span className="text-[11px] text-muted-foreground font-normal">
                              (Recipient name & phone for delivery)
                            </span>
                          </span>
                        </label>

                        {field.state.value && (
                          <div className="p-3.5 rounded-lg bg-amber-500/5 border border-amber-500/20 space-y-3 animate-in fade-in-50 duration-200">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <form.Field
                                name="shipping_recipient_name"
                                validators={{
                                  onChange: validateWithZod(orderRecipientNameSchema),
                                  onBlur: validateWithZod(orderRecipientNameSchema),
                                }}
                              >
                                {(subField) => (
                                  <FormFieldItem>
                                    <FormFieldLabel htmlFor="order_form_shipping_recipient_name" required>
                                      Recipient Name
                                    </FormFieldLabel>
                                    <Input
                                      id="order_form_shipping_recipient_name"
                                      placeholder="e.g. Rahima Begum"
                                      value={subField.state.value}
                                      onChange={(e) => subField.handleChange(e.target.value)}
                                      onBlur={subField.handleBlur}
                                    />
                                    <FormFieldError errors={subField.state.meta.errors} />
                                  </FormFieldItem>
                                )}
                              </form.Field>

                              <form.Field
                                name="shipping_phone"
                                validators={{
                                  onChange: validateWithZod(orderShippingPhoneSchema),
                                  onBlur: validateWithZod(orderShippingPhoneSchema),
                                }}
                              >
                                {(subField) => (
                                  <FormFieldItem>
                                    <FormFieldLabel htmlFor="order_form_shipping_phone" required>
                                      Shipping Phone Number
                                    </FormFieldLabel>
                                    <Input
                                      id="order_form_shipping_phone"
                                      placeholder="01XXXXXXXXX"
                                      value={subField.state.value}
                                      onChange={(e) => subField.handleChange(e.target.value)}
                                      onBlur={subField.handleBlur}
                                    />
                                    <FormFieldError errors={subField.state.meta.errors} />
                                    {/* Steadfast Delivery Record badge for shipping phone */}
                                    <SteadfastDeliveryRecordBadge phone={subField.state.value} variant="inline" />
                                  </FormFieldItem>
                                )}
                              </form.Field>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </form.Field>
                </div>
              </div>

              {/* ORDER STATUS & CHANNEL SECTION (BELOW CUSTOMER & DESTINATION DETAILS) */}
              <div className="p-3.5 sm:p-5 rounded-xl bg-card border shadow-xs space-y-4">
                <div className="flex items-center gap-2 border-b pb-2.5">
                  <div className="p-1.5 rounded-lg bg-amber-500/10 text-amber-600">
                    <RefreshCw className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">
                      {mode === "edit" ? "Order Status, Channel & Date" : "Order Channel & Date"}
                    </h3>
                    <p className="text-[11px] text-muted-foreground">
                      {mode === "edit"
                        ? "Current workflow processing status, incoming order sales channel, and order placement timestamp"
                        : "Incoming order sales channel and order placement timestamp"}
                    </p>
                  </div>
                </div>

                <div className={cn("grid grid-cols-1 gap-3 pt-0.5", mode === "edit" ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
                  {mode === "edit" && (
                    <form.Field name="status">
                      {(field) => (
                        <FormFieldItem>
                          <FormFieldLabel htmlFor="order_form_status">Order Status</FormFieldLabel>
                          <Select
                            value={field.state.value}
                            onValueChange={(val) => {
                              if (!val) return;
                              const newStatus = val as Order["status"];
                              field.handleChange(newStatus);
                              if (["shipped", "delivered", "partially_delivered", "cancelled", "returned"].includes(newStatus)) {
                                form.setFieldValue("is_paused", false);
                              }
                              const isNextDelivered = isOrderDeliveredStatus(newStatus);
                              const itemsList = form.state.values.items || [];
                              const sub = itemsList.reduce((sum, it) => sum + it.line_total, 0);
                              const ship = Number(form.state.values.shipping_total) || 0;
                              const disc = Number(form.state.values.discount_total) || 0;
                              const total = Math.max(0, sub - disc + ship);
                              const adv = Number(form.getFieldValue("advance_paid")) || 0;
                              if (newStatus === "delivered") {
                                form.setFieldValue("payment", "paid");
                                form.setFieldValue("amount_paid", total);
                              } else if (isNextDelivered) {
                                const curPaid = Number(form.getFieldValue("amount_paid")) || 0;
                                form.setFieldValue("amount_paid", Math.max(curPaid, adv));
                              } else {
                                form.setFieldValue("amount_paid", 0);
                              }
                              setTimeout(() => {
                                const isDraft = newStatus === "incomplete_order" || newStatus === "pending";
                                if (isDraft) {
                                  const clearIfEmpty = (fieldName: any) => {
                                    const val = form.getFieldValue(fieldName) as unknown;
                                    if (!val || (typeof val === "string" && !val.trim())) {
                                      form.setFieldMeta(fieldName, (prev) => ({
                                        ...prev,
                                        errorMap: {},
                                        errors: [],
                                      }));
                                    }
                                  };
                                  clearIfEmpty("customer");
                                  clearIfEmpty("address_line");
                                  clearIfEmpty("division");
                                  clearIfEmpty("district");
                                  clearIfEmpty("postal_code");
                                  clearIfEmpty("courier_name");
                                  clearIfEmpty("cancel_reason");
                                }
                                form.validateField("customer", "change");
                                form.validateField("address_line", "change");
                                form.validateField("division", "change");
                                form.validateField("district", "change");
                                form.validateField("postal_code", "change");
                                form.validateField("courier_name", "change");
                                form.validateField("cancel_reason", "change");
                                form.validateField("shipping_total", "change");
                              }, 0);
                            }}
                          >
                            <SelectTrigger id="order_form_status" className="w-full h-9 text-xs bg-background">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent className="z-[70]">
                              <SelectItem value="incomplete_order">Incomplete Order</SelectItem>
                              <SelectItem value="pending">Pending</SelectItem>
                              <SelectItem value="confirmed">Confirmed</SelectItem>
                              <SelectItem value="processing">Processing</SelectItem>
                              <SelectItem value="shipped">Shipped</SelectItem>
                              <SelectItem value="delivered">Delivered</SelectItem>
                              <SelectItem value="partially_delivered">Partially Delivered</SelectItem>
                              <SelectItem value="cancelled">Cancelled</SelectItem>
                              <SelectItem value="returned">Returned</SelectItem>
                            </SelectContent>
                          </Select>
                        </FormFieldItem>
                      )}
                    </form.Field>
                  )}

                  <form.Field
                    name="channel"
                    validators={{
                      onChangeListenTo: ["status"],
                      onBlurListenTo: ["status"],
                      onChange: ({ value }) => {
                        const curStatus = form.getFieldValue("status");
                        if (isFieldRequiredForStatus("channel", curStatus) && (!value || !value.trim())) {
                          return "Please select an order channel";
                        }
                        return undefined;
                      },
                      onBlur: ({ value }) => {
                        const curStatus = form.getFieldValue("status");
                        if (isFieldRequiredForStatus("channel", curStatus) && (!value || !value.trim())) {
                          return "Please select an order channel";
                        }
                        return undefined;
                      },
                    }}
                  >
                    {(field) => (
                      <FormFieldItem>
                        <form.Subscribe selector={(state) => state.values.status}>
                          {(currentStatus) => (
                            <FormFieldLabel
                              htmlFor="order_form_channel"
                              required={isFieldRequiredForStatus("channel", currentStatus)}
                            >
                              Order Channel
                            </FormFieldLabel>
                          )}
                        </form.Subscribe>
                        <Select
                          value={field.state.value || ""}
                          onValueChange={(val) => {
                            const nextVal = val === "__none__" ? "" : (val || "");
                            field.handleChange(nextVal as Order["channel"]);
                            if (nextVal === "web") {
                              setMatchedInquiry(null);
                              setRefCodeInput("");
                            }
                          }}
                        >
                          <SelectTrigger id="order_form_channel" className="w-full h-9 text-xs bg-background">
                            <SelectValue placeholder="-- Select Channel --" />
                          </SelectTrigger>
                          <SelectContent className="z-[70]">
                            <SelectItem value="__none__" className="text-muted-foreground italic">
                              -- Leave Blank --
                            </SelectItem>
                            <SelectItem value="phone">Phone Call</SelectItem>
                            <SelectItem value="whatsapp">WhatsApp</SelectItem>
                            <SelectItem value="walk_in">Walk-in Depot</SelectItem>
                            <SelectItem value="admin">Admin Desk</SelectItem>
                            <SelectItem value="web">Web Storefront</SelectItem>
                            <SelectItem value="facebook">Facebook Page</SelectItem>
                          </SelectContent>
                        </Select>
                        <FormFieldError errors={field.state.meta.errors} />
                      </FormFieldItem>
                    )}
                  </form.Field>

                  <form.Field name="order_date">
                    {(field) => (
                      <FormFieldItem>
                        <FormFieldLabel htmlFor="order_form_order_date" className="flex items-center gap-1.5">
                          <Clock className="h-3.5 w-3.5 text-amber-600" />
                          Order Date & Time
                        </FormFieldLabel>
                        <Input
                          id="order_form_order_date"
                          type="datetime-local"
                          value={field.state.value || ""}
                          onChange={(e) => field.handleChange(e.target.value)}
                          onBlur={field.handleBlur}
                          className="w-full h-9 text-xs sm:text-sm bg-background font-mono"
                        />
                        <FormFieldError errors={field.state.meta.errors} />
                      </FormFieldItem>
                    )}
                  </form.Field>
                </div>

                {/* Priority, Pause & Specific Sending Date */}
                <form.Subscribe
                  selector={(state) => ({
                    status: state.values.status,
                    isUrgent: Boolean(state.values.is_urgent),
                    isPaused: Boolean(state.values.is_paused),
                    sendingDate: state.values.sending_date || "",
                  })}
                >
                  {({ status, isUrgent, isPaused, sendingDate }) => {
                    const isFinalized = ["shipped", "delivered", "partially_delivered", "cancelled", "returned"].includes(status);
                    const todayKey = getDhakaTodayIsoDate();
                    const nowDhaka = toZonedTime(new Date(), DHAKA_TIMEZONE);
                    const tomorrowKey = formatDateFns(addDays(nowDhaka, 1), "yyyy-MM-dd");
                    const plus3Key = formatDateFns(addDays(nowDhaka, 3), "yyyy-MM-dd");
                    const normSend = normalizeSendingDate(sendingDate);

                    return (
                      <div className="p-3.5 rounded-xl bg-muted/25 border border-border/80 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                            <CalendarClock className="h-3.5 w-3.5 text-amber-600" />
                            Dispatch Priority &amp; Specific Sending Date
                          </span>
                          <div className="flex items-center gap-2 flex-wrap">
                            {isUrgent && (
                              <Badge className="bg-rose-600 text-white text-[10px] px-2 py-0.5 gap-1">
                                <Flame className="h-3 w-3" />
                                URGENT PARCEL
                              </Badge>
                            )}
                            {isPaused && !isFinalized && (
                              <Badge
                                variant="outline"
                                className="bg-amber-500/15 text-amber-900 dark:text-amber-300 border-amber-400 text-[10px] px-2 py-0.5 gap-1"
                              >
                                <PauseCircle className="h-3 w-3" />
                                {normSend ? `Paused until ${formatSendingDateDisplay(normSend)}` : "Paused"}
                              </Badge>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-start">
                          {/* Urgent Priority Switch */}
                          <div className="space-y-1.5">
                            <Label className="text-xs text-muted-foreground">Parcel Priority</Label>
                            <div className="grid grid-cols-2 gap-1.5">
                              <button
                                type="button"
                                onClick={() => form.setFieldValue("is_urgent", false)}
                                className={cn(
                                  "h-9 px-2.5 rounded-lg border text-xs font-medium transition-all cursor-pointer",
                                  !isUrgent
                                    ? "bg-background border-amber-600 text-foreground font-semibold shadow-2xs"
                                    : "bg-muted/40 border-border text-muted-foreground hover:text-foreground"
                                )}
                              >
                                Normal
                              </button>
                              <button
                                type="button"
                                onClick={() => form.setFieldValue("is_urgent", true)}
                                className={cn(
                                  "h-9 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1 transition-all cursor-pointer",
                                  isUrgent
                                    ? "bg-rose-600 border-rose-700 text-white font-bold shadow-xs"
                                    : "bg-background border-border text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                                )}
                              >
                                <Flame className="h-3.5 w-3.5" />
                                Urgent
                              </button>
                            </div>
                          </div>

                          {/* Pause Toggle */}
                          <div className="space-y-1.5">
                            <Label className="text-xs text-muted-foreground">Hold / Pause Order</Label>
                            <button
                              type="button"
                              disabled={isFinalized}
                              onClick={() => form.setFieldValue("is_paused", !isPaused)}
                              className={cn(
                                "w-full h-9 px-3 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all",
                                isFinalized
                                  ? "opacity-50 cursor-not-allowed bg-muted text-muted-foreground"
                                  : isPaused
                                  ? "bg-amber-600 border-amber-700 text-white cursor-pointer shadow-xs"
                                  : "bg-background border-border text-foreground hover:bg-muted/60 cursor-pointer"
                              )}
                            >
                              {isPaused && !isFinalized ? (
                                <>
                                  <PauseCircle className="h-3.5 w-3.5" />
                                  Paused (Click to Resume)
                                </>
                              ) : (
                                <>
                                  <PlayCircle className="h-3.5 w-3.5 text-emerald-600" />
                                  {isFinalized ? `Active (${status})` : "Active (Click to Pause)"}
                                </>
                              )}
                            </button>
                          </div>

                          {/* Specific Sending Date */}
                          <form.Field name="sending_date">
                            {(field) => (
                              <FormFieldItem>
                                <div className="flex items-center justify-between">
                                  <FormFieldLabel htmlFor="order_form_sending_date" className="text-xs text-muted-foreground">
                                    Specific Sending Date
                                  </FormFieldLabel>
                                  {field.state.value && (
                                    <button
                                      type="button"
                                      onClick={() => field.handleChange("")}
                                      className="text-[11px] text-muted-foreground hover:text-destructive cursor-pointer"
                                    >
                                      Clear
                                    </button>
                                  )}
                                </div>
                                <Input
                                  id="order_form_sending_date"
                                  type="date"
                                  value={field.state.value || ""}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    field.handleChange(val);
                                    if (val && val > todayKey && !isFinalized) {
                                      form.setFieldValue("is_paused", true);
                                    }
                                  }}
                                  className="h-9 text-xs font-mono bg-background"
                                />
                                <div className="flex flex-wrap gap-1 pt-0.5">
                                  <button
                                    type="button"
                                    onClick={() => field.handleChange(todayKey)}
                                    className="text-[10px] px-1.5 py-0.5 rounded border bg-background hover:bg-muted cursor-pointer"
                                  >
                                    Today
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      field.handleChange(tomorrowKey);
                                      if (!isFinalized) form.setFieldValue("is_paused", true);
                                    }}
                                    className="text-[10px] px-1.5 py-0.5 rounded border bg-background hover:bg-muted cursor-pointer"
                                  >
                                    Tomorrow
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      field.handleChange(plus3Key);
                                      if (!isFinalized) form.setFieldValue("is_paused", true);
                                    }}
                                    className="text-[10px] px-1.5 py-0.5 rounded border bg-background hover:bg-muted cursor-pointer"
                                  >
                                    +3 Days
                                  </button>
                                </div>
                              </FormFieldItem>
                            )}
                          </form.Field>
                        </div>

                        {isPaused && !isFinalized && (
                          <form.Field name="pause_reason">
                            {(field) => (
                              <FormFieldItem>
                                <FormFieldLabel htmlFor="order_form_pause_reason" className="text-xs">
                                  Pause Reason / Customer Instruction (Optional)
                                </FormFieldLabel>
                                <Input
                                  id="order_form_pause_reason"
                                  value={field.state.value || ""}
                                  onChange={(e) => field.handleChange(e.target.value)}
                                  placeholder="e.g. Customer out of Dhaka until 28 Nov, asked to dispatch later..."
                                  className="h-8 text-xs bg-background"
                                />
                              </FormFieldItem>
                            )}
                          </form.Field>
                        )}
                      </div>
                    );
                  }}
                </form.Subscribe>

                {/* Conditional Cancellation / Return Reason */}
                <form.Subscribe selector={(state) => state.values.status}>
                  {(status) => {
                    if (status !== "cancelled" && status !== "returned") return null;

                    return (
                      <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 space-y-2">
                        <form.Field
                          name="cancel_reason"
                          validators={{
                            onChangeListenTo: ["status"],
                            onBlurListenTo: ["status"],
                            onChange: ({ value }) => {
                              const curStatus = form.getFieldValue("status");
                              if (
                                isFieldRequiredForStatus("cancel_reason", curStatus) &&
                                (!value || value.trim().length < 3)
                              ) {
                                return `Please provide a reason for marking order as ${curStatus.replace("_", " ")}`;
                              }
                              return undefined;
                            },
                            onBlur: ({ value }) => {
                              const curStatus = form.getFieldValue("status");
                              if (
                                isFieldRequiredForStatus("cancel_reason", curStatus) &&
                                (!value || value.trim().length < 3)
                              ) {
                                return `Please provide a reason for marking order as ${curStatus.replace("_", " ")}`;
                              }
                              return undefined;
                            },
                            onSubmit: ({ value }) => {
                              const curStatus = form.getFieldValue("status");
                              if (
                                isFieldRequiredForStatus("cancel_reason", curStatus) &&
                                (!value || value.trim().length < 3)
                              ) {
                                return `Please provide a reason for marking order as ${curStatus.replace("_", " ")}`;
                              }
                              return undefined;
                            },
                          }}
                        >
                          {(field) => (
                            <FormFieldItem>
                              <FormFieldLabel
                                htmlFor="order_form_cancel_reason"
                                required={isFieldRequiredForStatus("cancel_reason", status)}
                                className="text-rose-900 dark:text-rose-200"
                              >
                                Reason for {status === "returned" ? "Return" : "Cancellation"}
                              </FormFieldLabel>

                              {status === "cancelled" && (
                                <div className="flex flex-wrap gap-1.5 pt-0.5 pb-1">
                                  {ORDER_CANCELLATION_REASONS.map((preset) => {
                                    const isSelected = field.state.value === preset;
                                    return (
                                      <button
                                        key={preset}
                                        type="button"
                                        onClick={() => {
                                          if (preset === "Other (Custom)") {
                                            if (ORDER_CANCELLATION_REASONS.includes(field.state.value as any)) {
                                              field.handleChange("");
                                            }
                                          } else {
                                            field.handleChange(preset);
                                          }
                                        }}
                                        className={`text-[11px] px-2.5 py-1 rounded-full border transition-all cursor-pointer ${
                                          isSelected
                                            ? "bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/70 dark:text-rose-200 dark:border-rose-700 font-medium shadow-xs"
                                            : "bg-background hover:bg-muted text-muted-foreground border-border/80"
                                        }`}
                                      >
                                        {preset}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}

                              <Textarea
                                id="order_form_cancel_reason"
                                placeholder={
                                  status === "returned"
                                    ? "e.g. Defective seal, damaged in transit, customer refused delivery..."
                                    : "e.g. Customer changed mind, stock out, duplicate order..."
                                }
                                value={field.state.value}
                                onChange={(e) => field.handleChange(e.target.value)}
                                onBlur={field.handleBlur}
                                rows={2}
                                className="text-xs bg-background"
                              />
                              <FormFieldError errors={field.state.meta.errors} />
                            </FormFieldItem>
                          )}
                        </form.Field>
                      </div>
                    );
                  }}
                </form.Subscribe>
              </div>

              {/* 2. ORDER ITEMS SECTION (FULL WIDTH) */}
              <div className="p-3.5 sm:p-5 rounded-xl bg-card border shadow-xs space-y-4">
                <form.Subscribe selector={(state) => state.values.items}>
                  {(items) => {
                    const itemsSubtotal = items.reduce((sum, it) => sum + it.line_total, 0);
                    const itemsTotalWeightKg = calculateOrderTotalWeightKg(
                      items,
                      availableCatalogProducts
                    );

                    return (
                      <>
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b pb-3">
                          <div className="flex items-start sm:items-center gap-2 min-w-0">
                            <div className="p-1.5 rounded-lg bg-amber-500/10 text-amber-600 shrink-0">
                              <PackageCheck className="h-4 w-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <h3 className="text-sm font-semibold text-foreground">Purchased Order Items</h3>
                                <Badge variant="secondary" className="font-mono text-xs font-semibold px-2 py-0">
                                  {items.length} item{items.length !== 1 ? "s" : ""}
                                </Badge>
                                <form.Subscribe selector={(state) => state.values.status}>
                                  {(currStatus) =>
                                    isFieldRequiredForStatus("items", currStatus) ? (
                                      <span className="text-destructive font-bold text-sm" title="Required for confirmed orders">*</span>
                                    ) : null
                                  }
                                </form.Subscribe>
                              </div>
                              <p className="text-[11px] text-muted-foreground">
                                Products, variations, custom unit pricing, and item quantities
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between sm:justify-end gap-3 w-full sm:w-auto shrink-0">
                            <div className="flex items-center gap-3 text-xs text-muted-foreground">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/20 text-amber-800 dark:text-amber-300 font-mono font-semibold">
                                <Scale className="h-3 w-3 text-amber-600 shrink-0" />
                                {formatWeightKgDisplay(itemsTotalWeightKg)}
                              </span>
                              <span>
                                Items Subtotal:{" "}
                                <span className="font-mono font-bold text-foreground">
                                  ৳ {itemsSubtotal.toLocaleString()}
                                </span>
                              </span>
                            </div>
                            <Button
                              id={mode === "edit" ? "btn-open-product-modal-edit" : "btn-open-product-modal-create"}
                              type="button"
                              size="sm"
                              onClick={handleOpenProductModal}
                              className="bg-amber-600 hover:bg-amber-700 text-white text-xs h-8 cursor-pointer shadow-xs shrink-0"
                            >
                              <Plus className="h-3.5 w-3.5 mr-1" />
                              Browse & Add Products
                            </Button>
                          </div>
                        </div>

                        {items.length === 0 ? (
                          <div className="p-8 text-center border-2 border-dashed rounded-xl bg-muted/20 space-y-3">
                            <div className="w-12 h-12 rounded-full bg-amber-100 dark:bg-amber-950/50 flex items-center justify-center mx-auto text-amber-600">
                              <PackagePlus className="h-6 w-6" />
                            </div>
                            <div className="space-y-1">
                              <p className="text-sm font-semibold text-foreground">No Products Added Yet</p>
                              <form.Subscribe selector={(state) => state.values.status}>
                                {(currStatus) => (
                                  <p className="text-xs text-muted-foreground max-w-md mx-auto">
                                    {currStatus === "incomplete_order" || currStatus === "pending"
                                      ? "Items are optional for incomplete and pending orders. Add products now or later."
                                      : "Please select at least one product from the catalog to place or update this order."}
                                  </p>
                                )}
                              </form.Subscribe>
                            </div>
                            <Button
                              id="btn-browse-select-products"
                              type="button"
                              size="sm"
                              onClick={handleOpenProductModal}
                              className="bg-amber-600 hover:bg-amber-700 text-white text-xs h-8 cursor-pointer"
                            >
                              <Plus className="h-3.5 w-3.5 mr-1" />
                              Browse Catalog Products
                            </Button>
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {/* Mobile Item Cards (< md) */}
                            <div className="md:hidden space-y-2.5">
                              {items.map((item) => {
                                const catalogProd = availableCatalogProducts.find(
                                  (p) => p.sku === item.sku || p.variant_id === item.variant_id
                                );
                                const imgUrl = catalogProd?.image;
                                const unitGrams = resolveOrderItemUnitWeightGrams(
                                  item,
                                  availableCatalogProducts
                                );
                                const lineWeightKg =
                                  unitGrams > 0
                                    ? Math.round(((unitGrams * item.quantity) / 1000) * 1000) / 1000
                                    : 0;

                                return (
                                  <div
                                    key={item.id}
                                    className="rounded-lg border bg-background p-3 space-y-2.5 shadow-2xs"
                                  >
                                    <div className="flex items-start justify-between gap-2">
                                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                                        {imgUrl ? (
                                          <img
                                            src={imgUrl}
                                            alt={item.product_name}
                                            className="h-10 w-10 rounded-md object-cover border shrink-0 bg-muted"
                                          />
                                        ) : (
                                          <div className="h-10 w-10 rounded-md border flex items-center justify-center bg-muted/60 shrink-0 text-muted-foreground">
                                            <PackageCheck className="h-4 w-4" />
                                          </div>
                                        )}
                                        <div className="min-w-0 flex-1">
                                          <p className="font-semibold text-foreground text-xs leading-snug break-words">
                                            {item.product_name}
                                          </p>
                                          <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                                            {item.variant_name && (
                                              <Badge
                                                variant="outline"
                                                className="text-[11px] py-0 px-1.5 h-5 border-amber-600/30 text-amber-700 dark:text-amber-400 font-medium"
                                              >
                                                {item.variant_name}
                                              </Badge>
                                            )}
                                            {lineWeightKg > 0 && (
                                              <Badge
                                                variant="outline"
                                                className="text-[11px] py-0 px-1.5 h-5 font-mono font-semibold border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                                              >
                                                {formatWeightKgDisplay(lineWeightKg)}
                                              </Badge>
                                            )}
                                            <span className="text-[10px] font-mono text-muted-foreground break-all">
                                              SKU: {item.sku}
                                            </span>
                                          </div>
                                        </div>
                                      </div>

                                      <Button
                                        id={`btn-item-remove-mobile-${item.sku}`}
                                        type="button"
                                        variant="ghost"
                                        size="icon-xs"
                                        className="h-8 w-8 text-destructive hover:bg-destructive/10 cursor-pointer shrink-0"
                                        onClick={() => handleRemoveItem(item.id)}
                                        title="Remove item"
                                      >
                                        <Trash2 className="h-4 w-4" />
                                      </Button>
                                    </div>

                                    <div className="grid grid-cols-2 gap-2 pt-2 border-t border-border/60">
                                      <div className="space-y-1">
                                        <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground block">
                                          Package
                                        </span>
                                        <Select
                                          value={item.package_type || detectItemPackageType(item.variant_name)}
                                          onValueChange={(val) => {
                                            if (val) handleUpdateItemPackageType(item.id, val);
                                          }}
                                        >
                                          <SelectTrigger
                                            id={`select-item-package-type-mobile-${item.id}`}
                                            className="h-8 w-full text-xs bg-card font-medium"
                                            title="Package Type"
                                          >
                                            <SelectValue />
                                          </SelectTrigger>
                                          <SelectContent className="z-[70]">
                                            {PACKAGE_TYPES.map((pt) => (
                                              <SelectItem key={pt} value={pt}>
                                                {pt}
                                              </SelectItem>
                                            ))}
                                          </SelectContent>
                                        </Select>
                                      </div>

                                      <div className="space-y-1">
                                        <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground block">
                                          Unit Price (BDT)
                                        </span>
                                        <div className="relative">
                                          <span className="absolute left-2.5 top-2 text-xs text-muted-foreground font-mono">
                                            ৳
                                          </span>
                                          <Input
                                            type="number"
                                            min="0"
                                            value={item.unit_price}
                                            onChange={(e) =>
                                              handleUpdateItemPrice(item.id, Number(e.target.value) || 0)
                                            }
                                            className="h-8 w-full pl-6 text-xs font-mono font-medium bg-card"
                                            title="Editable unit price"
                                          />
                                        </div>
                                      </div>
                                    </div>

                                    <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-border/50">
                                      <div className="flex items-center gap-1.5">
                                        <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground mr-1">
                                          Qty
                                        </span>
                                        <Button
                                          id={`btn-item-qty-minus-mobile-${item.sku}`}
                                          type="button"
                                          variant="outline"
                                          size="icon-xs"
                                          className="h-8 w-8 cursor-pointer"
                                          onClick={() => handleUpdateItemQty(item.id, item.quantity - 1)}
                                          disabled={item.quantity <= 1}
                                        >
                                          <Minus className="h-3.5 w-3.5" />
                                        </Button>
                                        <span
                                          id={`item-qty-val-mobile-${item.sku}`}
                                          className="w-8 text-center font-bold font-mono text-sm tabular-nums"
                                        >
                                          {item.quantity}
                                        </span>
                                        <Button
                                          id={`btn-item-qty-plus-mobile-${item.sku}`}
                                          type="button"
                                          variant="outline"
                                          size="icon-xs"
                                          className="h-8 w-8 cursor-pointer"
                                          onClick={() => handleUpdateItemQty(item.id, item.quantity + 1)}
                                        >
                                          <Plus className="h-3.5 w-3.5" />
                                        </Button>
                                      </div>

                                      <div className="text-right">
                                        <span className="text-[10px] text-muted-foreground block leading-none">
                                          Line Total
                                        </span>
                                        <span className="font-mono font-bold text-foreground text-sm tabular-nums">
                                          ৳ {item.line_total.toLocaleString()}
                                        </span>
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>

                            {/* Desktop Item Table (>= md) */}
                            <div className="hidden md:block overflow-x-auto rounded-lg border">
                              <table className="w-full text-left text-sm">
                                <thead className="bg-muted/60 text-muted-foreground uppercase text-xs font-semibold tracking-wider border-b">
                                  <tr>
                                    <th className="py-2.5 px-3">Product</th>
                                    <th className="py-2.5 px-3 w-32">Package Type</th>
                                    <th className="py-2.5 px-3 w-32">Unit Price (BDT)</th>
                                    <th className="py-2.5 px-3 w-36 text-center">Quantity</th>
                                    <th className="py-2.5 px-3 w-32 text-right">Line Total</th>
                                    <th className="py-2.5 px-3 w-14 text-center">Action</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-border">
                                  {items.map((item) => {
                                    const catalogProd = availableCatalogProducts.find(
                                      (p) => p.sku === item.sku || p.variant_id === item.variant_id
                                    );
                                    const imgUrl = catalogProd?.image;
                                    const unitGrams = resolveOrderItemUnitWeightGrams(
                                      item,
                                      availableCatalogProducts
                                    );
                                    const lineWeightKg =
                                      unitGrams > 0
                                        ? Math.round(((unitGrams * item.quantity) / 1000) * 1000) / 1000
                                        : 0;

                                    return (
                                      <tr key={item.id} className="hover:bg-muted/30 transition-colors">
                                        <td className="py-2.5 px-3">
                                          <div className="flex items-center gap-3">
                                            {imgUrl ? (
                                              <img
                                                src={imgUrl}
                                                alt={item.product_name}
                                                className="h-9 w-9 rounded-md object-cover border shrink-0 bg-muted"
                                              />
                                            ) : (
                                              <div className="h-9 w-9 rounded-md border flex items-center justify-center bg-muted/60 shrink-0 text-muted-foreground">
                                                <PackageCheck className="h-4 w-4" />
                                              </div>
                                            )}
                                            <div className="min-w-0">
                                              <p className="font-medium text-foreground text-sm truncate max-w-sm sm:max-w-md">
                                                {item.product_name}
                                              </p>
                                              <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                                                {item.variant_name && (
                                                  <Badge
                                                    variant="outline"
                                                    className="text-xs py-0.5 px-2 border-amber-600/30 text-amber-700 dark:text-amber-400 font-medium"
                                                  >
                                                    {item.variant_name}
                                                  </Badge>
                                                )}
                                                {lineWeightKg > 0 && (
                                                  <span className="text-xs font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                                                    • {formatWeightKgDisplay(lineWeightKg)}
                                                  </span>
                                                )}
                                                <span className="text-xs font-mono text-muted-foreground">
                                                  SKU: {item.sku}
                                                </span>
                                              </div>
                                            </div>
                                          </div>
                                        </td>
                                        <td className="py-2.5 px-3">
                                          <Select
                                            value={item.package_type || detectItemPackageType(item.variant_name)}
                                            onValueChange={(val) => {
                                              if (val) handleUpdateItemPackageType(item.id, val);
                                            }}
                                          >
                                            <SelectTrigger
                                              id={`select-item-package-type-${item.id}`}
                                              className="h-8 w-28 text-xs bg-background font-medium"
                                              title="Package Type"
                                            >
                                              <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent className="z-[70]">
                                              {PACKAGE_TYPES.map((pt) => (
                                                <SelectItem key={pt} value={pt}>
                                                  {pt}
                                                </SelectItem>
                                              ))}
                                            </SelectContent>
                                          </Select>
                                        </td>
                                        <td className="py-2.5 px-3">
                                          <div className="relative">
                                            <span className="absolute left-2.5 top-2 text-xs text-muted-foreground font-mono">
                                              ৳
                                            </span>
                                            <Input
                                              type="number"
                                              min="0"
                                              value={item.unit_price}
                                              onChange={(e) =>
                                                handleUpdateItemPrice(item.id, Number(e.target.value) || 0)
                                              }
                                              className="h-8 w-28 pl-5 text-sm font-mono font-medium"
                                              title="Editable unit price"
                                            />
                                          </div>
                                        </td>
                                        <td className="py-2.5 px-3">
                                          <div className="flex items-center justify-center gap-1.5">
                                            <Button
                                              id={`btn-item-qty-minus-${item.sku}`}
                                              type="button"
                                              variant="outline"
                                              size="icon-xs"
                                              className="h-6 w-6 cursor-pointer"
                                              onClick={() => handleUpdateItemQty(item.id, item.quantity - 1)}
                                              disabled={item.quantity <= 1}
                                            >
                                              <Minus className="h-3 w-3" />
                                            </Button>
                                            <span id={`item-qty-val-${item.sku}`} className="w-8 text-center font-bold font-mono text-sm">
                                              {item.quantity}
                                            </span>
                                            <Button
                                              id={`btn-item-qty-plus-${item.sku}`}
                                              type="button"
                                              variant="outline"
                                              size="icon-xs"
                                              className="h-6 w-6 cursor-pointer"
                                              onClick={() => handleUpdateItemQty(item.id, item.quantity + 1)}
                                            >
                                              <Plus className="h-3 w-3" />
                                            </Button>
                                          </div>
                                        </td>
                                        <td className="py-2.5 px-3 text-right">
                                          <span className="font-mono font-semibold text-foreground text-sm">
                                            ৳ {item.line_total.toLocaleString()}
                                          </span>
                                        </td>
                                        <td className="py-2.5 px-3 text-center">
                                          <Button
                                            id={`btn-item-remove-${item.sku}`}
                                            type="button"
                                            variant="ghost"
                                            size="icon-xs"
                                            className="h-7 w-7 text-destructive hover:bg-destructive/10 cursor-pointer mx-auto"
                                            onClick={() => handleRemoveItem(item.id)}
                                            title="Remove item"
                                          >
                                            <Trash2 className="h-3.5 w-3.5" />
                                          </Button>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground pt-1 px-1">
                              <div className="flex items-center gap-3">
                                <span>Total {items.length} product line{items.length !== 1 ? "s" : ""}</span>
                                <span className="inline-flex items-center gap-1 font-mono font-semibold text-foreground">
                                  <Scale className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                                  Total Weight: {formatWeightKgDisplay(itemsTotalWeightKg)}
                                </span>
                              </div>
                              <span>
                                Items Subtotal:{" "}
                                <strong className="text-foreground font-mono">
                                  ৳ {itemsSubtotal.toLocaleString()}
                                </strong>
                              </span>
                            </div>
                          </div>
                        )}
                      </>
                    );
                  }}
                </form.Subscribe>
              </div>

              {/* 3. 2-COLUMN GRID BELOW ORDER ITEMS */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6 items-start">
                {/* LEFT COLUMN: Delivery Related Fields & Order Notes */}
                <div className="space-y-4 sm:space-y-6 min-w-0">
                  {/* 3A. Delivery Related Fields Card */}
                  <div className="p-3.5 sm:p-5 rounded-xl bg-card border shadow-xs space-y-4">
                    <div className="flex items-center gap-2 border-b pb-2.5">
                      <div className="p-1.5 rounded-lg bg-amber-500/10 text-amber-600">
                        <Truck className="h-4 w-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-semibold text-foreground">Delivery & Logistics</h3>
                        <p className="text-[11px] text-muted-foreground">
                          Courier service partner, fulfillment state, and delivery instructions
                        </p>
                      </div>
                    </div>

                    <div className="space-y-3.5">
                      {/* Courier Service Partner */}
                      <form.Subscribe selector={(state) => state.values.status}>
                        {(status) => {
                          const needsCourier =
                            status === "processing" ||
                            status === "shipped" ||
                            status === "delivered" ||
                            status === "partially_delivered";

                          return (
                            <form.Field
                              name="courier_name"
                              validators={{
                                onChangeListenTo: ["status"],
                                onBlurListenTo: ["status"],
                                onChange: ({ value }) => {
                                  const curStatus = form.getFieldValue("status");
                                  if (
                                    isFieldRequiredForStatus("courier_name", curStatus) &&
                                    (!value || value.trim().length < 2)
                                  ) {
                                    return "Courier service name is required for processing or dispatched orders";
                                  }
                                  return undefined;
                                },
                                onBlur: ({ value }) => {
                                  const curStatus = form.getFieldValue("status");
                                  if (
                                    isFieldRequiredForStatus("courier_name", curStatus) &&
                                    (!value || value.trim().length < 2)
                                  ) {
                                    return "Courier service name is required for processing or dispatched orders";
                                  }
                                  return undefined;
                                },
                                onSubmit: ({ value }) => {
                                  const curStatus = form.getFieldValue("status");
                                  if (
                                    isFieldRequiredForStatus("courier_name", curStatus) &&
                                    (!value || value.trim().length < 2)
                                  ) {
                                    return "Courier service name is required for processing or dispatched orders";
                                  }
                                  return undefined;
                                },
                              }}
                            >
                              {(field) => {
                                const currentValue = field.state.value || "";
                                const isPreset = (BANGLADESH_COURIERS as readonly string[]).includes(currentValue);

                                return (
                                  <FormFieldItem>
                                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                                      <FormFieldLabel
                                        htmlFor="order_form_courier_name"
                                        required={isFieldRequiredForStatus("courier_name", status)}
                                        className="flex items-center gap-1.5"
                                      >
                                        <Truck className="h-3.5 w-3.5 text-amber-600" />
                                        Courier / Logistics Partner
                                      </FormFieldLabel>
                                      {needsCourier && (
                                        <Badge
                                          variant="outline"
                                          className="text-[10px] font-semibold border-amber-500 text-amber-700 dark:text-amber-300"
                                        >
                                          Required for {status.replace("_", " ")}
                                        </Badge>
                                      )}
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                      {/* Dropdown Preset Selector */}
                                      <Select
                                        value={isPreset ? currentValue : currentValue ? "other" : "none"}
                                        onValueChange={(val) => {
                                          if (!val || val === "none") {
                                            field.handleChange("");
                                          } else if (val !== "other") {
                                            field.handleChange(val);
                                          }
                                        }}
                                      >
                                        <SelectTrigger id="order_form_courier_select" className="w-full h-9 text-xs bg-background">
                                          <SelectValue placeholder="-- Choose Courier Service --" />
                                        </SelectTrigger>
                                        <SelectContent className="z-[70]">
                                          <SelectItem value="none">-- Choose Courier Service --</SelectItem>
                                          {BANGLADESH_COURIERS.map((c) => (
                                            <SelectItem key={c} value={c}>
                                              {c}
                                            </SelectItem>
                                          ))}
                                          <SelectItem value="other">Other / Custom Courier</SelectItem>
                                        </SelectContent>
                                      </Select>

                                      {/* Direct / Custom Input */}
                                      <Input
                                        id="order_form_courier_name"
                                        placeholder="Or type custom courier name..."
                                        value={field.state.value}
                                        onChange={(e) => field.handleChange(e.target.value)}
                                        onBlur={field.handleBlur}
                                        className="h-9 text-sm"
                                      />
                                    </div>

                                    {/* Preset Quick Buttons */}
                                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                                      {BANGLADESH_COURIERS.slice(0, 5).map((courierName) => (
                                        <button
                                          key={courierName}
                                          type="button"
                                          onClick={() => field.handleChange(courierName)}
                                          className={cn(
                                            "text-[11px] px-2 py-0.5 rounded-md border transition-colors cursor-pointer",
                                            currentValue === courierName
                                              ? "bg-amber-600 text-white border-amber-600 font-semibold"
                                              : "bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
                                          )}
                                        >
                                          {courierName}
                                        </button>
                                      ))}
                                    </div>

                                    <FormFieldError errors={field.state.meta.errors} />
                                  </FormFieldItem>
                                );
                              }}
                            </form.Field>
                          );
                        }}
                      </form.Subscribe>

                      {/* Fulfillment Status */}
                      <form.Field name="fulfillment">
                        {(field) => (
                          <FormFieldItem>
                            <FormFieldLabel htmlFor="order_form_fulfillment">Fulfillment Status</FormFieldLabel>
                            <Select
                              value={field.state.value}
                              onValueChange={(val) => {
                                if (val) field.handleChange(val as Order["fulfillment"]);
                              }}
                            >
                              <SelectTrigger id="order_form_fulfillment" className="w-full h-9 text-xs bg-background">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent className="z-[70]">
                                <SelectItem value="unfulfilled">Unfulfilled</SelectItem>
                                <SelectItem value="partial">Partial Fulfillment</SelectItem>
                                <SelectItem value="fulfilled">Fulfilled</SelectItem>
                              </SelectContent>
                            </Select>
                          </FormFieldItem>
                        )}
                      </form.Field>

                      {/* Delivery Instructions Note */}
                      <form.Field name="delivery_note">
                        {(field) => (
                          <FormFieldItem>
                            <FormFieldLabel htmlFor="order_form_delivery_note" className="flex items-center gap-1.5">
                              <Truck className="h-3.5 w-3.5 text-amber-600" />
                              Delivery Instructions for Courier / Dispatcher
                            </FormFieldLabel>
                            <Textarea
                              id="order_form_delivery_note"
                              placeholder="e.g. Call before delivery, gate passcode, delivery after 4 PM, floor instructions..."
                              value={field.state.value}
                              onChange={(e) => field.handleChange(e.target.value)}
                              onBlur={field.handleBlur}
                              rows={2}
                              className="text-xs bg-background"
                            />
                          </FormFieldItem>
                        )}
                      </form.Field>
                    </div>
                  </div>

                  {/* 3B. Order Notes Card: Previous Notes & Add New Note Option */}
                  <div className="p-3.5 sm:p-5 rounded-xl bg-card border shadow-xs space-y-4">
                    <div className="flex items-center justify-between gap-2 border-b pb-2.5">
                      <div className="flex items-center gap-2">
                        <div className="p-1.5 rounded-lg bg-amber-500/10 text-amber-600">
                          <MessageSquare className="h-4 w-4" />
                        </div>
                        <div>
                          <h3 className="text-sm font-semibold text-foreground">Order Notes & History</h3>
                          <p className="text-[11px] text-muted-foreground">
                            Manage order notes: edit, delete, or record new notes
                          </p>
                        </div>
                      </div>
                      <Badge variant="outline" className="text-[10px] font-mono">
                        {notesList.length} Note{notesList.length !== 1 ? "s" : ""}
                      </Badge>
                    </div>

                    {/* Notes List View */}
                    <div className="space-y-2">
                      <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5 text-amber-600" />
                        Recorded Notes Timeline
                      </Label>

                      {notesList.length === 0 ? (
                        <div className="p-3.5 rounded-lg border border-dashed bg-muted/20 text-center text-xs text-muted-foreground">
                          No notes recorded for this order yet.
                        </div>
                      ) : (
                        <div className="max-h-56 overflow-y-auto space-y-2 pr-1 rounded-lg border p-2 bg-muted/10">
                          {notesList.map((n) => {
                            const isEditing = editingNoteId === n.id;

                            if (isEditing) {
                              return (
                                <OrderEditNoteItem
                                  key={n.id}
                                  note={n}
                                  onSave={handleSaveEditNote}
                                  onCancel={handleCancelEditNote}
                                  isUpdating={isUpdatingNote}
                                />
                              );
                            }

                            return (
                              <div
                                key={n.id}
                                className="group p-2.5 rounded-lg bg-card border text-xs space-y-1.5 hover:border-muted-foreground/30 transition-colors"
                              >
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                                  <span className="font-semibold text-foreground flex items-center gap-1.5 min-w-0 truncate">
                                    {n.author}
                                  </span>
                                  <div className="flex items-center flex-wrap gap-1.5 shrink-0">
                                    {n.type === "delivery" || n.type === "delivery_note" ? (
                                      <Badge variant="outline" className="text-[9px] px-1.5 py-0 border-indigo-400 text-indigo-700 bg-indigo-50 dark:bg-indigo-950/40 dark:text-indigo-300">
                                        Delivery
                                      </Badge>
                                    ) : n.type === "packaging" || n.type === "packaging_note" ? (
                                      <Badge variant="outline" className="text-[9px] px-1.5 py-0 border-emerald-400 text-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 dark:text-emerald-300">
                                        Packaging
                                      </Badge>
                                    ) : n.type === "system" || n.type === "system_note" ? (
                                      <Badge variant="outline" className="text-[9px] px-1.5 py-0 border-sky-400 text-sky-700 bg-sky-50 dark:bg-sky-950/40 dark:text-sky-300">
                                        System
                                      </Badge>
                                    ) : n.type === "customer" ? (
                                      <Badge variant="outline" className="text-[9px] px-1.5 py-0 border-blue-400 text-blue-700 bg-blue-50 dark:bg-blue-950/40 dark:text-blue-300">
                                        Customer
                                      </Badge>
                                    ) : (
                                      <Badge variant="outline" className="text-[9px] px-1.5 py-0 border-amber-400 text-amber-700 bg-amber-50 dark:bg-amber-950/40 dark:text-amber-300">
                                        Staff
                                      </Badge>
                                    )}
                                    <span className="text-[10px] text-muted-foreground font-mono">{formatDateTime(n.created_at)}</span>

                                    {/* Edit and Delete Actions */}
                                    <div className="flex items-center gap-0.5 ml-1">
                                      <Button
                                        id={`btn-edit-note-${n.id}`}
                                        type="button"
                                        variant="ghost"
                                        size="icon-xs"
                                        className="h-6 w-6 text-muted-foreground hover:text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/50 cursor-pointer"
                                        onClick={() => handleStartEditNote(n)}
                                        title="Edit note"
                                      >
                                        <Edit className="h-3 w-3" />
                                      </Button>
                                      <Button
                                        id={`btn-delete-note-${n.id}`}
                                        type="button"
                                        variant="ghost"
                                        size="icon-xs"
                                        className="h-6 w-6 text-muted-foreground hover:text-destructive hover:bg-destructive/10 cursor-pointer"
                                        onClick={() => handleDeleteNote(n.id)}
                                        title="Delete note"
                                      >
                                        <Trash2 className="h-3 w-3" />
                                      </Button>
                                    </div>
                                  </div>
                                </div>
                                <p className="text-muted-foreground text-xs whitespace-pre-wrap">{n.text}</p>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Add New Note Option Composer (isolated state to prevent re-rendering the whole dialog on typing) */}
                    <OrderNewNoteComposer
                      onAddNote={handleAddNote}
                      pendingNoteRef={pendingNoteRef}
                    />
                  </div>
                </div>

                {/* RIGHT COLUMN: Financial Related Fields & Final Calculation */}
                <div className="space-y-4 sm:space-y-6 min-w-0">
                  {/* 3C. Financial Related Fields Card */}
                  <div className="p-3.5 sm:p-5 rounded-xl bg-card border shadow-xs space-y-4">
                    <div className="flex items-center gap-2 border-b pb-2.5">
                      <div className="p-1.5 rounded-lg bg-amber-500/10 text-amber-600">
                        <CreditCard className="h-4 w-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-semibold text-foreground">Financial & Payment</h3>
                        <p className="text-[11px] text-muted-foreground">
                          Payment method, payment status, delivery charge, and discount
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <form.Field name="method">
                        {(field) => (
                          <FormFieldItem>
                            <form.Subscribe selector={(state) => state.values.status}>
                              {(currentStatus) => (
                                <FormFieldLabel
                                  htmlFor="order_form_method"
                                  required={isFieldRequiredForStatus("method", currentStatus)}
                                >
                                  Payment Method
                                </FormFieldLabel>
                              )}
                            </form.Subscribe>
                            <Select
                              value={field.state.value}
                              onValueChange={(val) => {
                                if (val) field.handleChange(val as Order["method"]);
                              }}
                            >
                              <SelectTrigger id="order_form_method" className="w-full h-9 text-xs bg-background">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent className="z-[70]">
                                <SelectItem value="cod">Cash on Delivery (COD)</SelectItem>
                                <SelectItem value="bkash">bKash</SelectItem>
                                <SelectItem value="nagad">Nagad</SelectItem>
                                <SelectItem value="rocket">Rocket</SelectItem>
                                <SelectItem value="bank_transfer">Bank Transfer</SelectItem>
                                <SelectItem value="cash">Cash</SelectItem>
                                <SelectItem value="card">Credit / Debit Card</SelectItem>
                                <SelectItem value="credit_terms">Credit Terms (Business)</SelectItem>
                              </SelectContent>
                            </Select>
                          </FormFieldItem>
                        )}
                      </form.Field>

                      <form.Field name="payment">
                        {(field) => (
                          <FormFieldItem>
                            <FormFieldLabel htmlFor="order_form_payment">Payment Status</FormFieldLabel>
                            <Select
                              value={field.state.value}
                              onValueChange={(val) => {
                                if (!val) return;
                                const newPayment = val as Order["payment"];
                                field.handleChange(newPayment);

                                const items = form.state.values.items || [];
                                const subtotal = items.reduce((sum, it) => sum + it.line_total, 0);
                                const shipping = Number(form.state.values.shipping_total) || 0;
                                const discount = Number(form.state.values.discount_total) || 0;
                                const grandTotal = Math.max(0, subtotal - discount + shipping);
                                const isDelivered = isOrderDeliveredStatus(form.state.values.status);

                                if (!isDelivered) {
                                  form.setFieldValue("amount_paid", 0);
                                  if (newPayment === "paid") {
                                    form.setFieldValue("advance_paid", grandTotal);
                                  } else if (newPayment === "unpaid") {
                                    form.setFieldValue("advance_paid", 0);
                                  } else if (newPayment === "partially_paid") {
                                    const currAdv = Number(form.state.values.advance_paid) || 0;
                                    if (currAdv <= 0 || currAdv >= grandTotal) {
                                      const half = Math.round(grandTotal / 2);
                                      form.setFieldValue("advance_paid", half > 0 ? half : 500);
                                    }
                                  }
                                } else {
                                  if (newPayment === "paid") {
                                    form.setFieldValue("amount_paid", grandTotal);
                                  } else if (newPayment === "unpaid") {
                                    form.setFieldValue("amount_paid", 0);
                                  } else if (newPayment === "partially_paid") {
                                    const adv = Number(form.state.values.advance_paid) || 0;
                                    const curr = Number(form.state.values.amount_paid) || 0;
                                    if (curr <= 0 || curr >= grandTotal) {
                                      const half = Math.round(grandTotal / 2);
                                      form.setFieldValue("amount_paid", Math.max(adv, half > 0 ? half : 500));
                                    }
                                  }
                                }
                              }}
                            >
                              <SelectTrigger id="order_form_payment" className="w-full h-9 text-xs bg-background">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent className="z-[70]">
                                <SelectItem value="unpaid">Unpaid</SelectItem>
                                <SelectItem value="partially_paid">Partially Paid</SelectItem>
                                <SelectItem value="paid">Paid</SelectItem>
                                <SelectItem value="refunded">Refunded</SelectItem>
                              </SelectContent>
                            </Select>
                          </FormFieldItem>
                        )}
                      </form.Field>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <form.Field
                        name="shipping_total"
                        validators={{
                          onChangeListenTo: ["status"],
                          onBlurListenTo: ["status"],
                          onChange: ({ value }) => {
                            const status = form.getFieldValue("status");
                            const isReq = isFieldRequiredForStatus("shipping_total", status);
                            if (value === "" || value === undefined || value === null || (typeof value === "number" && isNaN(value))) {
                              return isReq ? "Please enter the delivery charge (enter 0 for free delivery or pickup)" : undefined;
                            }
                            return validateWithZod(orderShippingTotalSchema)({ value });
                          },
                          onBlur: ({ value }) => {
                            const status = form.getFieldValue("status");
                            const isReq = isFieldRequiredForStatus("shipping_total", status);
                            if (value === "" || value === undefined || value === null || (typeof value === "number" && isNaN(value))) {
                              return isReq ? "Please enter the delivery charge (enter 0 for free delivery or pickup)" : undefined;
                            }
                            return validateWithZod(orderShippingTotalSchema)({ value });
                          },
                          onSubmit: ({ value }) => {
                            const status = form.getFieldValue("status");
                            const isReq = isFieldRequiredForStatus("shipping_total", status);
                            if (value === "" || value === undefined || value === null || (typeof value === "number" && isNaN(value))) {
                              return isReq ? "Please enter the delivery charge (enter 0 for free delivery or pickup)" : undefined;
                            }
                            return validateWithZod(orderShippingTotalSchema)({ value });
                          },
                        }}
                      >
                        {(field) => (
                          <FormFieldItem>
                            <form.Subscribe selector={(state) => state.values.status}>
                              {(currentStatus) => (
                                <FormFieldLabel
                                  htmlFor="order_form_shipping_total"
                                  required={isFieldRequiredForStatus("shipping_total", currentStatus)}
                                >
                                  Delivery Charge (BDT)
                                </FormFieldLabel>
                              )}
                            </form.Subscribe>
                            <div className="relative">
                              <span className="absolute left-3 top-2 text-xs text-muted-foreground font-mono">
                                ৳
                              </span>
                              <Input
                                id="order_form_shipping_total"
                                type="number"
                                min="0"
                                placeholder="Delivery fee (BDT)"
                                value={
                                  field.state.value === "" ||
                                  field.state.value === undefined ||
                                  field.state.value === null
                                    ? ""
                                    : field.state.value
                                }
                                onChange={(e) =>
                                  field.handleChange(
                                    e.target.value === "" ? ("" as any) : Number(e.target.value)
                                  )
                                }
                                onBlur={field.handleBlur}
                                className="pl-7 font-mono font-medium h-9"
                              />
                            </div>
                            <FormFieldError errors={field.state.meta.errors} />
                            <div className="flex flex-wrap gap-1.5 pt-0.5">
                              {[
                                { label: "Depot (৳0)", val: 0 },
                                { label: "Dhaka (৳80)", val: 80 },
                                { label: "Outside (৳130)", val: 130 },
                                { label: "Bulk (৳1,500)", val: 1500 },
                              ].map((preset) => (
                                <button
                                  key={preset.label}
                                  type="button"
                                  onClick={() => field.handleChange(preset.val)}
                                  className="text-[10px] px-1.5 py-0.5 rounded-md border bg-card hover:bg-muted transition-colors text-muted-foreground hover:text-foreground cursor-pointer"
                                >
                                  {preset.label}
                                </button>
                              ))}
                            </div>
                          </FormFieldItem>
                        )}
                      </form.Field>

                      <form.Field
                        name="discount_total"
                        validators={{
                          onChange: validateWithZod(orderDiscountTotalSchema),
                          onBlur: validateWithZod(orderDiscountTotalSchema),
                        }}
                      >
                        {(field) => (
                          <FormFieldItem>
                            <FormFieldLabel htmlFor="order_form_discount_total">
                              Discount (BDT)
                            </FormFieldLabel>
                            <div className="relative">
                              <span className="absolute left-3 top-2 text-xs text-muted-foreground font-mono">
                                ৳
                              </span>
                              <Input
                                id="order_form_discount_total"
                                type="number"
                                min="0"
                                value={field.state.value}
                                onChange={(e) => field.handleChange(Number(e.target.value) || 0)}
                                onBlur={field.handleBlur}
                                className="pl-7 font-mono h-9"
                              />
                            </div>
                            <FormFieldError errors={field.state.meta.errors} />
                          </FormFieldItem>
                        )}
                      </form.Field>
                    </div>

                    {/* Advance Paid (Pre-Delivery) & Total Amount Paid (Post-Delivery) */}
                    <form.Subscribe selector={partialPaymentSelector}>
                      {({ status, payment, items, shipping_total, discount_total, advance_paid, amount_paid }) => {
                        const isDelivered = isOrderDeliveredStatus(status);
                        if (!isDelivered && payment !== "partially_paid" && payment !== "paid") {
                          return null;
                        }

                        const subtotal = items.reduce((sum, it) => sum + it.line_total, 0);
                        const totalWeightKg = calculateOrderTotalWeightKg(
                          items,
                          availableCatalogProducts
                        );
                        const shipping = Number(shipping_total) || 0;
                        const discount = Number(discount_total) || 0;
                        const grandTotal = Math.max(0, subtotal - discount + shipping);
                        const currentAdv = Math.max(0, Number(advance_paid) || 0);
                        const currentPaid = isDelivered ? Math.max(0, Number(amount_paid) || 0) : 0;

                        if (!isDelivered) {
                          const due = Math.max(0, grandTotal - currentAdv);
                          return (
                            <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-3">
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <FormFieldLabel htmlFor="order_form_advance_paid" className="text-amber-800 dark:text-amber-300 font-semibold flex items-center gap-1.5 normal-case tracking-normal">
                                  <CreditCard className="h-4 w-4 text-amber-600" />
                                  {payment === "paid" ? "Advance Paid (100% Prepaid)" : "Advance Paid (Pre-Delivery Collection)"}
                                </FormFieldLabel>
                                <span className="text-xs font-mono font-medium text-amber-900 dark:text-amber-200">
                                  Total: ৳ {grandTotal.toLocaleString()}
                                </span>
                              </div>

                              <form.Field
                                name="advance_paid"
                                validators={{
                                  onChange: validateWithZod(orderAdvancePaidSchema),
                                  onBlur: validateWithZod(orderAdvancePaidSchema),
                                }}
                              >
                                {(field) => {
                                  const advVal = Number(field.state.value) || 0;
                                  const remDue = Math.max(0, grandTotal - advVal);

                                  return (
                                    <div className="space-y-2">
                                      <div className="relative">
                                        <span className="absolute left-3 top-2.5 text-sm font-bold text-muted-foreground font-mono">
                                          ৳
                                        </span>
                                        <Input
                                          id="order_form_advance_paid"
                                          type="number"
                                          min="0"
                                          max={grandTotal}
                                          value={field.state.value === 0 ? "" : field.state.value}
                                          onChange={(e) => {
                                            const val = e.target.value === "" ? 0 : Number(e.target.value);
                                            field.handleChange(val);
                                            form.setFieldValue("amount_paid", 0);
                                            if (grandTotal > 0 && val >= grandTotal) {
                                              form.setFieldValue("payment", "paid");
                                            } else if (val > 0 && val < grandTotal) {
                                              form.setFieldValue("payment", "partially_paid");
                                            }
                                          }}
                                          onBlur={field.handleBlur}
                                          placeholder="Enter advance amount received..."
                                          className="pl-7 font-mono font-bold text-base h-10 bg-background"
                                        />
                                      </div>
                                      <FormFieldError errors={field.state.meta.errors} />

                                      {/* Preset Quick Fill Buttons */}
                                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                        <span className="text-[10px] text-muted-foreground font-semibold uppercase tracking-wider mr-1">
                                          Quick Fill:
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            field.handleChange(500);
                                            form.setFieldValue("amount_paid", 0);
                                            if (grandTotal > 500) form.setFieldValue("payment", "partially_paid");
                                          }}
                                          className="px-2 py-0.5 rounded-md border text-xs font-mono bg-background hover:bg-muted font-medium transition-colors cursor-pointer"
                                        >
                                          ৳ 500
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            field.handleChange(1000);
                                            form.setFieldValue("amount_paid", 0);
                                            if (grandTotal > 1000) form.setFieldValue("payment", "partially_paid");
                                          }}
                                          className="px-2 py-0.5 rounded-md border text-xs font-mono bg-background hover:bg-muted font-medium transition-colors cursor-pointer"
                                        >
                                          ৳ 1,000
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const half = Math.round(grandTotal * 0.5);
                                            field.handleChange(half);
                                            form.setFieldValue("amount_paid", 0);
                                            if (half > 0 && half < grandTotal) form.setFieldValue("payment", "partially_paid");
                                          }}
                                          className="px-2 py-0.5 rounded-md border text-xs font-mono bg-background hover:bg-muted font-medium transition-colors cursor-pointer"
                                        >
                                          50% (৳ {Math.round(grandTotal * 0.5).toLocaleString()})
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            field.handleChange(grandTotal);
                                            form.setFieldValue("amount_paid", 0);
                                            form.setFieldValue("payment", "paid");
                                          }}
                                          className="px-2 py-0.5 rounded-md border text-xs font-mono bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 font-semibold transition-colors cursor-pointer"
                                        >
                                          100% (৳ {grandTotal.toLocaleString()})
                                        </button>
                                      </div>

                                      {/* Breakdown Badges */}
                                      <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                                        <div className="p-2.5 rounded-lg bg-background/90 border border-emerald-500/20 space-y-0.5">
                                          <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">
                                            Advance Paid
                                          </span>
                                          <p className="font-mono font-bold text-sm text-emerald-600">
                                            ৳ {advVal.toLocaleString()}
                                          </p>
                                        </div>
                                        <div className="p-2.5 rounded-lg bg-background/90 border border-rose-500/20 space-y-0.5">
                                          <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">
                                            Remaining Due (COD)
                                          </span>
                                          <p className={`font-mono font-bold text-sm ${remDue > 0 ? "text-rose-600" : "text-muted-foreground"}`}>
                                            ৳ {due > 0 ? remDue.toLocaleString() : "0"}
                                          </p>
                                        </div>
                                      </div>
                                      <p className="text-[11px] text-amber-800/80 dark:text-amber-300/80">
                                        Total Paid After Delivery remains ৳ 0 until the order is delivered.
                                      </p>
                                    </div>
                                  );
                                }}
                              </form.Field>
                            </div>
                          );
                        }

                        const codCollected = Math.max(0, currentPaid - currentAdv);
                        const dueAfterDelivery = Math.max(0, grandTotal - currentPaid);

                        return (
                          <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <FormFieldLabel className="text-emerald-800 dark:text-emerald-300 font-semibold flex items-center gap-1.5 normal-case tracking-normal">
                                <CreditCard className="h-4 w-4 text-emerald-600" />
                                Post-Delivery Payment Settlement
                              </FormFieldLabel>
                              <span className="text-xs font-mono font-medium text-emerald-900 dark:text-emerald-200">
                                Total: ৳ {grandTotal.toLocaleString()}
                              </span>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <form.Field
                                name="advance_paid"
                                validators={{
                                  onChange: validateWithZod(orderAdvancePaidSchema),
                                  onBlur: validateWithZod(orderAdvancePaidSchema),
                                }}
                              >
                                {(field) => (
                                  <FormFieldItem>
                                    <FormFieldLabel htmlFor="order_form_advance_paid">Advance Paid</FormFieldLabel>
                                    <div className="relative">
                                      <span className="absolute left-3 top-2.5 text-sm font-bold text-muted-foreground font-mono">
                                        ৳
                                      </span>
                                      <Input
                                        id="order_form_advance_paid"
                                        type="number"
                                        min="0"
                                        max={grandTotal}
                                        value={field.state.value === 0 ? "" : field.state.value}
                                        onChange={(e) => {
                                          const val = e.target.value === "" ? 0 : Number(e.target.value);
                                          field.handleChange(val);
                                        }}
                                        onBlur={field.handleBlur}
                                        placeholder="0"
                                        className="pl-7 font-mono font-bold text-base h-10 bg-background"
                                      />
                                    </div>
                                    <FormFieldError errors={field.state.meta.errors} />
                                  </FormFieldItem>
                                )}
                              </form.Field>

                              <form.Field
                                name="amount_paid"
                                validators={{
                                  onChange: validateWithZod(orderAmountPaidSchema),
                                  onBlur: validateWithZod(orderAmountPaidSchema),
                                }}
                              >
                                {(field) => (
                                  <FormFieldItem>
                                    <FormFieldLabel htmlFor="order_form_amount_paid">
                                      Total Amount Paid (After Delivery)
                                    </FormFieldLabel>
                                    <div className="relative">
                                      <span className="absolute left-3 top-2.5 text-sm font-bold text-muted-foreground font-mono">
                                        ৳
                                      </span>
                                      <Input
                                        id="order_form_amount_paid"
                                        type="number"
                                        min="0"
                                        max={grandTotal}
                                        value={field.state.value === 0 ? "" : field.state.value}
                                        onChange={(e) => {
                                          const val = e.target.value === "" ? 0 : Number(e.target.value);
                                          field.handleChange(val);
                                          if (grandTotal > 0 && val >= grandTotal) {
                                            form.setFieldValue("payment", "paid");
                                          } else if (val > 0) {
                                            form.setFieldValue("payment", "partially_paid");
                                          }
                                        }}
                                        onBlur={field.handleBlur}
                                        placeholder="Enter total paid after delivery..."
                                        className="pl-7 font-mono font-bold text-base h-10 bg-background"
                                      />
                                    </div>
                                    <FormFieldError errors={field.state.meta.errors} />
                                  </FormFieldItem>
                                )}
                              </form.Field>
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1 text-xs">
                              <div className="p-2 rounded-lg bg-background/90 border space-y-0.5">
                                <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">
                                  Advance
                                </span>
                                <p className="font-mono font-bold text-sm text-foreground">
                                  ৳ {currentAdv.toLocaleString()}
                                </p>
                              </div>
                              <div className="p-2 rounded-lg bg-background/90 border border-emerald-500/20 space-y-0.5">
                                <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">
                                  Delivery COD
                                </span>
                                <p className="font-mono font-bold text-sm text-emerald-600">
                                  ৳ {codCollected.toLocaleString()}
                                </p>
                              </div>
                              <div className="col-span-2 sm:col-span-1 p-2 rounded-lg bg-background/90 border border-rose-500/20 space-y-0.5">
                                <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">
                                  Due Balance
                                </span>
                                <p className={`font-mono font-bold text-sm ${dueAfterDelivery > 0 ? "text-rose-600" : "text-muted-foreground"}`}>
                                  ৳ {dueAfterDelivery.toLocaleString()}
                                </p>
                              </div>
                            </div>
                          </div>
                        );
                      }}
                    </form.Subscribe>
                  </div>

                  {/* 3D. Final Calculation Summary Card */}
                  <div className="p-3.5 sm:p-5 rounded-xl bg-card border shadow-xs space-y-3">
                    <div className="flex items-center justify-between border-b pb-2.5">
                      <div className="flex items-center gap-2">
                        <div className="p-1.5 rounded-lg bg-amber-500/10 text-amber-600">
                          <Receipt className="h-4 w-4" />
                        </div>
                        <div>
                          <h3 className="text-sm font-semibold text-foreground">Final Calculation</h3>
                          <p className="text-[11px] text-muted-foreground">Live order summary and payable balance</p>
                        </div>
                      </div>
                    </div>

                    <form.Subscribe selector={orderSummarySelector}>
                      {({ status, items, shipping_total, discount_total, payment, advance_paid, amount_paid }) => {
                        const subtotal = items.reduce((sum, it) => sum + it.line_total, 0);
                        const totalWeightKg = calculateOrderTotalWeightKg(
                          items,
                          availableCatalogProducts
                        );
                        const hasShipping =
                          shipping_total !== "" &&
                          shipping_total !== null &&
                          shipping_total !== undefined &&
                          !Number.isNaN(Number(shipping_total));
                        const shipping = hasShipping ? Number(shipping_total) : 0;
                        const discount = Number(discount_total) || 0;
                        const grandTotal = Math.max(0, subtotal - discount + shipping);
                        const isDelivered = isOrderDeliveredStatus(status);
                        const advPaid = Math.max(0, Number(advance_paid) || 0);
                        const postPaid = isDelivered ? Math.max(0, Number(amount_paid) || 0) : 0;
                        const effectivePaid = isDelivered ? postPaid : advPaid;
                        const due = payment === "paid" ? 0 : Math.max(0, grandTotal - effectivePaid);

                        return (
                          <div className="space-y-2 text-xs pt-1">
                            <div className="flex justify-between text-muted-foreground">
                              <span>Items Subtotal ({items.length} item{items.length !== 1 ? "s" : ""})</span>
                              <span className="font-mono font-medium text-foreground">৳ {subtotal.toLocaleString()}</span>
                            </div>
                            <div className="flex justify-between text-muted-foreground">
                              <span>Delivery Charge</span>
                              {hasShipping ? (
                                <span className="font-mono font-medium text-foreground">+ ৳ {shipping.toLocaleString()}</span>
                              ) : (
                                <span className="text-muted-foreground italic">Not set</span>
                              )}
                            </div>
                            {discount > 0 && (
                              <div className="flex justify-between text-emerald-600 font-medium">
                                <span>Discount Applied</span>
                                <span className="font-mono">- ৳ {discount.toLocaleString()}</span>
                              </div>
                            )}
                            <div className="flex justify-between items-center text-foreground font-semibold pt-0.5">
                              <span>Total Parcel Weight</span>
                              <Badge
                                variant="outline"
                                className="font-mono text-xs bg-amber-500/10 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-700"
                              >
                                <Scale className="h-3 w-3 mr-1 text-amber-600 shrink-0" />
                                {formatWeightKgDisplay(totalWeightKg)}
                              </Badge>
                            </div>

                            <div className="border-t pt-2.5 mt-2 flex justify-between items-baseline font-bold text-base text-foreground">
                              <span>Net Total Payable</span>
                              <span className="font-mono text-lg text-amber-600 dark:text-amber-400">
                                ৳ {grandTotal.toLocaleString()}
                              </span>
                            </div>

                            {payment === "partially_paid" || advPaid > 0 || (isDelivered && postPaid > 0) ? (
                              <div className="pt-2 border-t border-dashed space-y-1.5">
                                {advPaid > 0 && (
                                  <div className="flex justify-between text-emerald-600 font-medium">
                                    <span>Advance Paid:</span>
                                    <span className="font-mono font-semibold">৳ {advPaid.toLocaleString()}</span>
                                  </div>
                                )}
                                {isDelivered && (
                                  <div className="flex justify-between text-emerald-700 dark:text-emerald-400 font-medium">
                                    <span>Total Paid (After Delivery):</span>
                                    <span className="font-mono font-semibold">৳ {postPaid.toLocaleString()}</span>
                                  </div>
                                )}
                                {due > 0 ? (
                                  <div className="flex justify-between text-rose-600 font-bold">
                                    <span>{isDelivered ? "Remaining Due:" : "Due on Delivery (COD):"}</span>
                                    <span className="font-mono font-bold">৳ {due.toLocaleString()}</span>
                                  </div>
                                ) : payment === "paid" ? (
                                  <div className="flex justify-between items-center text-emerald-600 font-semibold text-xs">
                                    <span>Payment Status:</span>
                                    <Badge variant="outline" className="border-emerald-500 text-emerald-600 bg-emerald-500/10 font-mono text-[11px]">
                                      {isDelivered ? "Fully Paid (৳ 0 Due)" : "Fully Prepaid Advance (৳ 0 Due)"}
                                    </Badge>
                                  </div>
                                ) : null}
                              </div>
                            ) : payment === "paid" ? (
                              <div className="pt-2 border-t border-dashed flex justify-between items-center text-emerald-600 font-semibold text-xs">
                                <span>Payment Status:</span>
                                <Badge variant="outline" className="border-emerald-500 text-emerald-600 bg-emerald-500/10 font-mono text-[11px]">
                                  Fully Paid (৳ 0 Due)
                                </Badge>
                              </div>
                            ) : (
                              <div className="pt-2 border-t border-dashed flex justify-between items-center text-muted-foreground text-xs">
                                <span>Payment Status:</span>
                                <span className="font-mono font-semibold text-foreground">Due on Delivery (৳ {grandTotal.toLocaleString()})</span>
                              </div>
                            )}
                          </div>
                        );
                      }}
                    </form.Subscribe>
                  </div>
                </div>
              </div>
            </div>

            <DialogFooter className="shrink-0 border-t bg-popover/95 backdrop-blur-xs px-4 sm:px-6 lg:px-8 py-3 sm:py-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-4 flex flex-row items-center justify-between sm:justify-between gap-2">
              <form.Subscribe selector={footerPayableSelector}>
                {({ items, shipping_total, discount_total }) => {
                  const subtotal = items.reduce((sum, it) => sum + it.line_total, 0);
                  const totalWeightKg = calculateOrderTotalWeightKg(
                    items,
                    availableCatalogProducts
                  );
                  const shipping = Number(shipping_total) || 0;
                  const discount = Number(discount_total) || 0;
                  const grandTotal = Math.max(0, subtotal - discount + shipping);
                  return (
                    <div className="flex items-center gap-4 text-left min-w-0">
                      <div>
                        <span className="text-[10px] sm:text-[11px] text-muted-foreground block leading-tight">
                          Net Payable
                        </span>
                        <span className="font-mono font-bold text-sm sm:text-base text-amber-600 dark:text-amber-400 tabular-nums">
                          ৳ {grandTotal.toLocaleString()}
                        </span>
                      </div>
                      <div className="border-l pl-3">
                        <span className="text-[10px] sm:text-[11px] text-muted-foreground block leading-tight">
                          Parcel Weight
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono font-semibold text-xs sm:text-sm text-foreground tabular-nums">
                          <Scale className="h-3 w-3 text-amber-600 shrink-0" />
                          {formatWeightKgDisplay(totalWeightKg)}
                        </span>
                      </div>
                    </div>
                  );
                }}
              </form.Subscribe>

              <div className="flex items-center gap-2 ml-auto shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => onOpenChange(false)}
                  className="h-9 px-3 sm:px-4 text-xs sm:text-sm cursor-pointer"
                >
                  Cancel
                </Button>
                <Button
                  id="btn-submit-order-form"
                  type="submit"
                  disabled={isSubmitting}
                  className="h-9 px-3.5 sm:px-4 text-xs sm:text-sm bg-amber-600 hover:bg-amber-700 text-white cursor-pointer"
                >
                  {isSubmitting
                    ? (mode === "edit" ? "Saving..." : "Placing Order...")
                    : mode === "edit"
                      ? "Save Changes"
                      : "Place Order"}
                </Button>
              </div>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* PRODUCT SELECTION MODAL (2-COLUMN SPLIT POS BROWSER & CART) */}
      <form.Subscribe selector={(state) => state.values.items}>
        {(formItems) => (
          <ProductPickerModal
            open={isProductModalOpen}
            onOpenChange={setIsProductModalOpen}
            catalogProducts={availableCatalogProducts}
            currentItems={Array.isArray(formItems) ? formItems : []}
            onApplyItems={handleApplyModalProducts}
          />
        )}
      </form.Subscribe>

      {/* AI PICTURE ORDER EXTRACTOR MODAL (CREATE MODE ONLY) */}
      {mode === "create" && (
        <form.Subscribe
          selector={(state) => ({
            customer: state.values.customer,
            phone: state.values.phone,
            address_line: state.values.address_line,
            items: state.values.items,
          })}
        >
          {(snapshot) => {
            const currentItems = Array.isArray(snapshot.items) ? snapshot.items : [];
            const existingHasData = Boolean(
              (snapshot.customer || "").trim() ||
                (snapshot.phone || "").trim() ||
                (snapshot.address_line || "").trim() ||
                currentItems.length > 0
            );
            return (
              <GeminiOrderExtractDialog
                open={isAiExtractOpen}
                onOpenChange={setIsAiExtractOpen}
                availableCatalogProducts={availableCatalogProducts}
                geoDivisions={geoDivisions}
                geoDistricts={geoDistricts}
                existingHasData={existingHasData}
                existingItemCount={currentItems.length}
                onApply={handleApplyExtractedOrder}
              />
            );
          }}
        </form.Subscribe>
      )}
    </>
  );
}
