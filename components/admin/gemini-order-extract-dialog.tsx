"use client";

import * as React from "react";
import imageCompression from "browser-image-compression";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  ClipboardPaste,
  FileText,
  ImagePlus,
  Loader2,
  PackagePlus,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/ui/responsive-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { extractOrderFromPicturesAction } from "@/actions/ai-order";
import {
  ALLOWED_ORDER_IMAGE_MIME_TYPES,
  MAX_ORDER_EXTRACT_IMAGES,
  MAX_ORDER_EXTRACT_IMAGE_BYTES,
  MAX_ORDER_EXTRACT_TEXT_LENGTH,
  type AllowedOrderImageMimeType,
  type NormalizedExtractedOrder,
  type NormalizedExtractedOrderItem,
} from "@/lib/gemini/order-extract";
import { resolveGeoLocationForOrderForm } from "@/lib/customer-autofill";
import { BANGLADESH_COURIERS } from "@/lib/validations/order";
import type { DbGeoDistrict, DbGeoDivision } from "@/lib/supabase";
import type { CatalogProduct } from "@/types/order";

export interface ApplyExtractedOrderPayload {
  extracted: NormalizedExtractedOrder;
  onlyFillEmpty: boolean;
  itemMergeMode: "append" | "replace";
}

export interface GeminiOrderExtractDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  availableCatalogProducts: CatalogProduct[];
  geoDivisions: DbGeoDivision[];
  geoDistricts: DbGeoDistrict[];
  existingHasData: boolean;
  existingItemCount: number;
  onApply: (payload: ApplyExtractedOrderPayload) => void;
}

interface AttachedOrderPicture {
  id: string;
  name: string;
  mimeType: AllowedOrderImageMimeType;
  base64Data: string;
  previewUrl: string;
  sizeBytes: number;
}

function normalizeImageMimeType(rawType: string): AllowedOrderImageMimeType | null {
  const lower = (rawType || "").toLowerCase().trim();
  if (lower === "image/jpg") return "image/jpeg";
  if ((ALLOWED_ORDER_IMAGE_MIME_TYPES as readonly string[]).includes(lower)) {
    return lower as AllowedOrderImageMimeType;
  }
  return null;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = result.indexOf(",");
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error("Failed to read image file."));
    reader.readAsDataURL(blob);
  });
}

async function prepareOrderPicture(file: File): Promise<AttachedOrderPicture> {
  const detectedMime = normalizeImageMimeType(file.type);
  if (!detectedMime) {
    throw new Error(
      `Unsupported image type "${file.type || file.name}". Use PNG, JPEG, WebP, or GIF.`
    );
  }

  let workingBlob: Blob = file;
  let finalMime: AllowedOrderImageMimeType = detectedMime;

  if (detectedMime !== "image/gif" && file.size > 220 * 1024) {
    try {
      const compressed = await imageCompression(file, {
        maxSizeMB: 0.45,
        maxWidthOrHeight: 1920,
        useWebWorker: true,
      });
      workingBlob = compressed;
      finalMime = normalizeImageMimeType(compressed.type) || detectedMime;
    } catch {
      workingBlob = file;
    }
  }

  if (workingBlob.size > MAX_ORDER_EXTRACT_IMAGE_BYTES) {
    throw new Error(
      `"${file.name}" is still larger than 2 MB after compression. Try cropping or using a smaller screenshot.`
    );
  }

  const base64Data = await blobToBase64(workingBlob);
  const previewUrl = URL.createObjectURL(workingBlob);

  return {
    id: `pic-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: file.name || "pasted-image",
    mimeType: finalMime,
    base64Data,
    previewUrl,
    sizeBytes: workingBlob.size,
  };
}

function formatBytesCompact(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getConfidenceBadgeClass(
  confidence: NormalizedExtractedOrderItem["confidence"]
): string {
  switch (confidence) {
    case "high":
      return "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30";
    case "medium":
      return "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30";
    case "low":
      return "bg-orange-500/10 text-orange-700 dark:text-orange-300 border-orange-500/30";
    default:
      return "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30";
  }
}

export function GeminiOrderExtractDialog({
  open,
  onOpenChange,
  availableCatalogProducts,
  geoDivisions,
  geoDistricts,
  existingHasData,
  existingItemCount,
  onApply,
}: GeminiOrderExtractDialogProps) {
  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange}>
      <ResponsiveDialogContent
        id="dialog-content-ai-order-extract"
        overlayClassName="z-[55]"
        className="z-[60] w-[96vw] sm:w-[92vw] max-w-4xl h-[92dvh] max-h-[92dvh] p-0 gap-0 overflow-hidden flex flex-col"
        mobileClassName="h-[94dvh] max-h-[94dvh] p-0"
      >
        <ResponsiveDialogHeader className="px-4 pt-4 pb-3 sm:px-6 border-b shrink-0 bg-card text-left">
          <div className="pr-8">
            <ResponsiveDialogTitle className="flex flex-wrap items-center gap-2 text-base sm:text-lg">
              <span
                aria-hidden="true"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-400 shrink-0"
              >
                <Sparkles className="h-4 w-4" />
              </span>
              <span>Fill Order with AI (Text / Picture)</span>
              <Badge
                variant="outline"
                className="text-[10px] font-mono border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
              >
                gemini-4-hydrogen
              </Badge>
            </ResponsiveDialogTitle>
            <ResponsiveDialogDescription className="text-xs mt-1">
              Paste messy chat/SMS/order text, drop or paste up to{" "}
              {MAX_ORDER_EXTRACT_IMAGES} screenshots, or combine both. Inputs are
              never stored after extraction.
            </ResponsiveDialogDescription>
          </div>
        </ResponsiveDialogHeader>

        {open ? (
          <GeminiOrderExtractBody
            onOpenChange={onOpenChange}
            availableCatalogProducts={availableCatalogProducts}
            geoDivisions={geoDivisions}
            geoDistricts={geoDistricts}
            existingHasData={existingHasData}
            existingItemCount={existingItemCount}
            onApply={onApply}
          />
        ) : null}
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

function GeminiOrderExtractBody({
  onOpenChange,
  availableCatalogProducts,
  geoDivisions,
  geoDistricts,
  existingHasData,
  existingItemCount,
  onApply,
}: Omit<GeminiOrderExtractDialogProps, "open">) {
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const messyTextRef = React.useRef<HTMLTextAreaElement | null>(null);
  const [messyText, setMessyText] = React.useState("");
  const [pictures, setPictures] = React.useState<AttachedOrderPicture[]>([]);
  const picturesRef = React.useRef<AttachedOrderPicture[]>([]);
  const [hint, setHint] = React.useState("");
  const [isDragging, setIsDragging] = React.useState(false);
  const [isPreparingFiles, setIsPreparingFiles] = React.useState(false);
  const [isExtracting, setIsExtracting] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [isMissingKey, setIsMissingKey] = React.useState(false);
  const [draft, setDraft] = React.useState<NormalizedExtractedOrder | null>(null);
  const [metaInfo, setMetaInfo] = React.useState<{
    model?: string;
    totalTokens?: number;
  } | null>(null);
  const [onlyFillEmpty, setOnlyFillEmpty] = React.useState(existingHasData);
  const [itemMergeMode, setItemMergeMode] = React.useState<"append" | "replace">(
    "append"
  );

  React.useEffect(() => {
    picturesRef.current = pictures;
  }, [pictures]);

  React.useEffect(() => {
    return () => {
      for (const pic of picturesRef.current) {
        URL.revokeObjectURL(pic.previewUrl);
      }
    };
  }, []);

  const addFiles = React.useCallback(async (incomingFiles: File[]) => {
    if (incomingFiles.length === 0) return;

    const remainingSlots = MAX_ORDER_EXTRACT_IMAGES - picturesRef.current.length;
    if (remainingSlots <= 0) {
      toast.info(
        `Maximum of ${MAX_ORDER_EXTRACT_IMAGES} pictures reached. Remove one to add another.`
      );
      return;
    }

    const filesToProcess = incomingFiles.slice(0, remainingSlots);
    if (incomingFiles.length > remainingSlots) {
      toast.info(
        `Added ${remainingSlots} picture(s); maximum is ${MAX_ORDER_EXTRACT_IMAGES}.`
      );
    }

    setIsPreparingFiles(true);
    setErrorMessage(null);
    try {
      const prepared: AttachedOrderPicture[] = [];
      for (const file of filesToProcess) {
        try {
          const item = await prepareOrderPicture(file);
          prepared.push(item);
        } catch (err: unknown) {
          const msg =
            err instanceof Error ? err.message : "Could not process image.";
          toast.error(msg);
        }
      }
      if (prepared.length > 0) {
        setPictures((prev) => [...prev, ...prepared]);
      }
    } finally {
      setIsPreparingFiles(false);
    }
  }, []);

  // Support Ctrl+V image pasting anywhere while this modal is open
  React.useEffect(() => {
    const handleWindowPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items || items.length === 0) return;

      const pastedFiles: File[] = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.kind === "file" && item.type.startsWith("image/")) {
          const f = item.getAsFile();
          if (f) pastedFiles.push(f);
        }
      }

      if (pastedFiles.length > 0) {
        e.preventDefault();
        void addFiles(pastedFiles);
        toast.success(
          `Pasted ${pastedFiles.length} picture${pastedFiles.length > 1 ? "s" : ""} from clipboard.`
        );
      }
    };

    window.addEventListener("paste", handleWindowPaste);
    return () => window.removeEventListener("paste", handleWindowPaste);
  }, [addFiles]);

  const handleRemovePicture = (id: string) => {
    setPictures((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  };

  const handlePasteMessyText = async () => {
    setErrorMessage(null);
    if (!navigator.clipboard?.readText) {
      messyTextRef.current?.focus();
      toast.info("Clipboard button unavailable — press Ctrl+V inside the text box.");
      return;
    }
    try {
      const clipText = await navigator.clipboard.readText();
      const trimmed = clipText.trim();
      if (!trimmed) {
        messyTextRef.current?.focus();
        toast.info("Clipboard has no plain text (if you copied a screenshot, press Ctrl+V).");
        return;
      }
      setMessyText((prev) => {
        const next = prev.trim() ? `${prev.trim()}\n\n${trimmed}` : trimmed;
        return next.slice(0, MAX_ORDER_EXTRACT_TEXT_LENGTH);
      });
      toast.success("Pasted text from clipboard.");
      messyTextRef.current?.focus();
    } catch {
      messyTextRef.current?.focus();
      toast.info("Browser blocked clipboard read — press Ctrl+V inside the text box.");
    }
  };

  const canExtract =
    pictures.length > 0 ||
    messyText.trim().length >= 3 ||
    hint.trim().length >= 3;

  const handleExtract = async () => {
    if (!canExtract) {
      setErrorMessage(
        "Paste messy order text or upload/paste at least one picture."
      );
      return;
    }

    setIsExtracting(true);
    setErrorMessage(null);
    setIsMissingKey(false);

    try {
      const result = await extractOrderFromPicturesAction({
        images: pictures.map((p) => ({
          data: p.base64Data,
          mimeType: p.mimeType,
        })),
        messyText,
        hint,
      });

      if (!result.success || !result.data) {
        setErrorMessage(
          result.error || "Failed to extract order details."
        );
        setIsMissingKey(result.code === "MISSING_API_KEY");
        return;
      }

      const resolvedGeo = resolveGeoLocationForOrderForm(
        result.data.division,
        result.data.district,
        geoDivisions,
        geoDistricts
      );

      setDraft({
        ...result.data,
        division: resolvedGeo.division || result.data.division,
        district: resolvedGeo.district || result.data.district,
      });
      setMetaInfo({
        model: result.model,
        totalTokens: result.totalTokens,
      });

      const unmatchedCount = result.data.items.filter(
        (it) => it.confidence === "unmatched"
      ).length;
      if (unmatchedCount > 0) {
        toast.info(
          `Extracted order details — ${unmatchedCount} item(s) need manual catalog selection.`
        );
      } else {
        toast.success("Order details extracted! Review and apply to form.");
      }
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : "Unexpected error calling Gemini."
      );
    } finally {
      setIsExtracting(false);
    }
  };

  const updateDraftField = <K extends keyof NormalizedExtractedOrder>(
    key: K,
    value: NormalizedExtractedOrder[K]
  ) => {
    setDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
  };

  const handleItemProductChange = (itemId: string, selectedKey: string) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        items: prev.items.map((item) => {
          if (item.id !== itemId) return item;
          if (!selectedKey || selectedKey === "__unmatched__") {
            return {
              ...item,
              matchedSku: "",
              matchedVariantId: "",
              catalogUnitPrice: null,
              hasCustomPrice: false,
              confidence: "unmatched",
            };
          }
          const prod = availableCatalogProducts.find(
            (p) => (p.variant_id || p.sku) === selectedKey || p.sku === selectedKey
          );
          if (!prod) return item;
          const catalogPrice = Math.max(0, Number(prod.unit_price) || 0);
          return {
            ...item,
            matchedSku: prod.sku,
            matchedVariantId: prod.variant_id || "",
            catalogUnitPrice: catalogPrice,
            unitPrice: catalogPrice,
            hasCustomPrice: false,
            confidence: "high",
            reason: "Manually selected from catalog",
          };
        }),
      };
    });
  };

  const handleItemQtyChange = (itemId: string, qty: number) => {
    const safeQty = Math.max(1, Math.round(Number(qty) || 1));
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            items: prev.items.map((it) =>
              it.id === itemId ? { ...it, quantity: safeQty } : it
            ),
          }
        : prev
    );
  };

  const handleItemPriceChange = (itemId: string, price: number) => {
    const safePrice = Math.max(0, Math.round(Number(price) || 0));
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            items: prev.items.map((it) =>
              it.id === itemId
                ? {
                    ...it,
                    unitPrice: safePrice,
                    hasCustomPrice:
                      it.catalogUnitPrice !== null &&
                      safePrice !== Math.round(it.catalogUnitPrice),
                  }
                : it
            ),
          }
        : prev
    );
  };

  const handleRemoveDraftItem = (itemId: string) => {
    setDraft((prev) =>
      prev
        ? { ...prev, items: prev.items.filter((it) => it.id !== itemId) }
        : prev
    );
  };

  const handleAddBlankDraftItem = () => {
    setDraft((prev) => {
      if (!prev) return prev;
      const newItem: NormalizedExtractedOrderItem = {
        id: `ai-item-${Date.now()}`,
        rawText: "Added manually in preview",
        matchedSku: "",
        matchedVariantId: "",
        quantity: 1,
        unitPrice: 0,
        catalogUnitPrice: null,
        hasCustomPrice: false,
        confidence: "unmatched",
        reason: "Select a catalog product",
      };
      return { ...prev, items: [...prev.items, newItem] };
    });
  };

  const handleApply = () => {
    if (!draft) return;
    onApply({
      extracted: draft,
      onlyFillEmpty,
      itemMergeMode: existingItemCount > 0 ? itemMergeMode : "replace",
    });
    onOpenChange(false);
  };

  const matchedItemCount = draft
    ? draft.items.filter((it) => Boolean(it.matchedSku || it.matchedVariantId)).length
    : 0;
  const unmatchedItemCount = draft
    ? draft.items.length - matchedItemCount
    : 0;

  const draftDivision = draft?.division || "";
  const filteredDistrictsForDraft = React.useMemo(() => {
    if (!draftDivision) return geoDistricts;
    const divObj = geoDivisions.find(
      (d) => d.name.toLowerCase() === draftDivision.trim().toLowerCase()
    );
    if (!divObj) return geoDistricts;
    return geoDistricts.filter((dist) => dist.division_id === divObj.id);
  }, [draftDivision, geoDivisions, geoDistricts]);

  return (
    <>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-4 space-y-4">
          {/* Unified Dual-Input Grid: Messy Text + Pictures */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-stretch">
            {/* Messy Text Paste Box */}
            <div className="lg:col-span-7 rounded-xl border bg-card p-3.5 flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label
                  htmlFor="ai_order_extract_messy_text"
                  className="text-xs font-semibold text-foreground flex items-center gap-1.5"
                >
                  <FileText
                    aria-hidden="true"
                    className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0"
                  />
                  <span>Messy Order Text / Chat Paste</span>
                </Label>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handlePasteMessyText()}
                    disabled={isExtracting}
                    className="h-8 px-2.5 text-xs gap-1.5 cursor-pointer"
                  >
                    <ClipboardPaste aria-hidden="true" className="h-3.5 w-3.5" />
                    Paste
                  </Button>
                  {messyText.length > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setMessyText("")}
                      disabled={isExtracting}
                      aria-label="Clear messy text"
                      className="h-8 px-2.5 text-xs gap-1 text-muted-foreground hover:text-destructive cursor-pointer"
                    >
                      <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                      Clear
                    </Button>
                  )}
                </div>
              </div>

              <Textarea
                ref={messyTextRef}
                id="ai_order_extract_messy_text"
                value={messyText}
                onChange={(e) => setMessyText(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                    e.preventDefault();
                    if (canExtract && !isExtracting && !isPreparingFiles) {
                      void handleExtract();
                    }
                  }
                }}
                disabled={isExtracting}
                maxLength={MAX_ORDER_EXTRACT_TEXT_LENGTH}
                placeholder={
                  "Paste any messy WhatsApp/Messenger thread, SMS, or notes here...\nExample:\nRahim Vai 01711-XXXXXX\nHouse 14, Rd 6, Mirpur 10, Dhaka\n2kg patali jar ar 1 ta jhola gur\n500 bkash advance pathaise TrxID 9AB123"
                }
                className="flex-1 min-h-[155px] sm:min-h-[180px] text-xs leading-relaxed resize-y bg-background"
              />

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span>Supports বাংলা, Banglish &amp; English chat blobs</span>
                <span className="font-mono">
                  {messyText.length.toLocaleString()} /{" "}
                  {MAX_ORDER_EXTRACT_TEXT_LENGTH.toLocaleString()} ·{" "}
                  <kbd className="px-1 py-0.5 text-[10px] rounded border bg-muted">
                    Ctrl+Enter
                  </kbd>{" "}
                  to extract
                </span>
              </div>
            </div>

            {/* Compact Pictures Dropzone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                setIsDragging(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const dropped = Array.from(e.dataTransfer.files || []).filter(
                  (f) => f.type.startsWith("image/")
                );
                void addFiles(dropped);
              }}
              className={cn(
                "lg:col-span-5 rounded-xl border-2 border-dashed transition-colors p-3.5 flex flex-col justify-between gap-2.5",
                isDragging
                  ? "border-amber-500 bg-amber-500/10"
                  : "border-border bg-muted/20 hover:border-amber-500/50"
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <Label
                  htmlFor="ai_order_extract_file_input"
                  className="text-xs font-semibold text-foreground flex items-center gap-1.5"
                >
                  <ImagePlus
                    aria-hidden="true"
                    className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0"
                  />
                  <span>
                    Pictures ({pictures.length}/{MAX_ORDER_EXTRACT_IMAGES})
                  </span>
                </Label>
                {pictures.length > 0 && pictures.length < MAX_ORDER_EXTRACT_IMAGES && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isPreparingFiles || isExtracting}
                    className="h-8 px-2.5 text-xs gap-1.5 cursor-pointer"
                  >
                    <ImagePlus aria-hidden="true" className="h-3.5 w-3.5" />
                    Add
                  </Button>
                )}
              </div>

              <input
                id="ai_order_extract_file_input"
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                multiple
                className="sr-only"
                onChange={(e) => {
                  const selected = Array.from(e.target.files || []);
                  void addFiles(selected);
                  e.target.value = "";
                }}
              />

              {pictures.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center py-4 space-y-2.5">
                  <div
                    aria-hidden="true"
                    className="h-10 w-10 rounded-full bg-amber-500/10 text-amber-600 flex items-center justify-center"
                  >
                    <ImagePlus className="h-5 w-5" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-foreground">
                      Optional: Drop or paste screenshots
                    </p>
                    <p className="text-[11px] text-muted-foreground max-w-[240px]">
                      Attach chat screenshots, bKash slips, or handwritten notes.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={isPreparingFiles || isExtracting}
                      className="h-8 px-3 text-xs gap-1.5 cursor-pointer"
                    >
                      <Upload aria-hidden="true" className="h-3.5 w-3.5" />
                      Upload
                    </Button>
                    <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground px-2 py-1 rounded-md bg-background border">
                      <ClipboardPaste aria-hidden="true" className="h-3 w-3 text-amber-600" />
                      Ctrl+V image
                    </span>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2 flex-1 content-start">
                  {pictures.map((pic, index) => (
                    <div
                      key={pic.id}
                      className="relative group rounded-lg border bg-background overflow-hidden"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={pic.previewUrl}
                        alt={`Order picture ${index + 1}`}
                        className="w-full h-24 object-cover bg-muted/40"
                      />
                      <button
                        type="button"
                        onClick={() => handleRemovePicture(pic.id)}
                        disabled={isExtracting}
                        aria-label={`Remove picture ${index + 1}`}
                        className="absolute top-1.5 right-1.5 h-7 w-7 sm:h-6 sm:w-6 rounded-full bg-background/95 border shadow-xs flex items-center justify-center text-muted-foreground hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 cursor-pointer"
                      >
                        <X aria-hidden="true" className="h-3.5 w-3.5" />
                      </button>
                      <div className="px-2 py-1 border-t text-[10px] text-muted-foreground flex items-center justify-between gap-1">
                        <span className="truncate font-medium">#{index + 1}</span>
                        <span className="font-mono shrink-0">
                          {formatBytesCompact(pic.sizeBytes)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {isPreparingFiles && (
                <div
                  role="status"
                  className="flex items-center justify-center gap-2 text-xs text-muted-foreground pt-1"
                >
                  <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                  Optimizing picture(s)...
                </div>
              )}
            </div>
          </div>

          {/* Slim Optional Staff Override / Extra Note */}
          <div className="space-y-1">
            <Label
              htmlFor="ai_order_extract_hint"
              className="text-xs font-medium text-foreground"
            >
              Extra Staff Instruction / Channel Override (Optional)
            </Label>
            <Input
              id="ai_order_extract_hint"
              value={hint}
              onChange={(e) => setHint(e.target.value)}
              disabled={isExtracting}
              placeholder="e.g. Channel is Facebook, deliver via Steadfast, or 500 tk advance confirmed..."
              className="h-9 text-xs"
            />
          </div>

          {/* Live status announcement for accessibility */}
          <div aria-live="polite" className="sr-only">
            {isExtracting
              ? "Extracting order details with Gemini AI."
              : draft
                ? `Extracted order details with ${draft.items.length} item lines.`
                : errorMessage || ""}
          </div>

          {/* Error Banner */}
          {errorMessage && (
            <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive space-y-1.5">
              <div className="flex items-start gap-2 font-medium">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{errorMessage}</span>
              </div>
              {isMissingKey && (
                <p className="text-[11px] text-muted-foreground pl-6">
                  Add{" "}
                  <code className="px-1 py-0.5 rounded bg-muted font-mono">
                    GEMINI_API_KEY=your_api_key
                  </code>{" "}
                  to <code className="px-1 py-0.5 rounded bg-muted font-mono">.env</code>{" "}
                  and restart Next.js.
                </p>
              )}
            </div>
          )}

          {/* Extracted Preview & Editor */}
          {draft && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5 sm:p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-500/20 pb-2.5">
                <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                  <Check className="h-4 w-4" />
                  Extracted Order Preview (Editable)
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge
                    variant="outline"
                    className={cn(
                      "text-[10px] capitalize",
                      getConfidenceBadgeClass(draft.confidence)
                    )}
                  >
                    {draft.confidence} confidence
                  </Badge>
                  {metaInfo?.model && (
                    <Badge variant="outline" className="text-[10px] font-mono">
                      {metaInfo.model}
                    </Badge>
                  )}
                  {typeof metaInfo?.totalTokens === "number" && (
                    <Badge variant="outline" className="text-[10px] font-mono">
                      {metaInfo.totalTokens} tokens
                    </Badge>
                  )}
                </div>
              </div>

              {/* Warnings */}
              {(draft.warnings.length > 0 || unmatchedItemCount > 0) && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs space-y-1">
                  <div className="font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    Please verify before applying:
                  </div>
                  <ul className="list-disc pl-5 space-y-0.5 text-[11px] text-amber-900/90 dark:text-amber-200/90">
                    {unmatchedItemCount > 0 && (
                      <li>
                        {unmatchedItemCount} item(s) could not be matched to a catalog SKU —
                        select a matching product below or remove them.
                      </li>
                    )}
                    {draft.warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Customer & Address Grid */}
              <div className="rounded-lg bg-background border p-3 space-y-3">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Customer &amp; Delivery Destination
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="space-y-1">
                    <Label className="text-[11px]">Customer Name</Label>
                    <Input
                      value={draft.customerName}
                      onChange={(e) =>
                        updateDraftField("customerName", e.target.value)
                      }
                      placeholder="Not detected"
                      className="h-8 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px]">Phone Number</Label>
                    <Input
                      value={draft.phone}
                      onChange={(e) => updateDraftField("phone", e.target.value)}
                      placeholder="01XXXXXXXXX"
                      className="h-8 text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px]">Alternative Phone</Label>
                    <Input
                      value={draft.alternativePhone}
                      onChange={(e) =>
                        updateDraftField("alternativePhone", e.target.value)
                      }
                      placeholder="Optional"
                      className="h-8 text-xs font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="space-y-1">
                    <Label className="text-[11px]">Division</Label>
                    <Select
                      value={draft.division || "__none__"}
                      onValueChange={(val) => {
                        const nextDiv = !val || val === "__none__" ? "" : val;
                        setDraft((prev) =>
                          prev
                            ? {
                                ...prev,
                                division: nextDiv,
                                district:
                                  nextDiv !== prev.division ? "" : prev.district,
                              }
                            : prev
                        );
                      }}
                    >
                      <SelectTrigger className="h-8 text-xs w-full">
                        <SelectValue placeholder="Select division" />
                      </SelectTrigger>
                      <SelectContent className="z-[70]">
                        <SelectItem value="__none__">(Unspecified)</SelectItem>
                        {geoDivisions.map((div) => (
                          <SelectItem key={div.id} value={div.name}>
                            {div.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-[11px]">District</Label>
                    <Select
                      value={draft.district || "__none__"}
                      onValueChange={(val) =>
                        updateDraftField(
                          "district",
                          !val || val === "__none__" ? "" : val
                        )
                      }
                    >
                      <SelectTrigger className="h-8 text-xs w-full">
                        <SelectValue placeholder="Select district" />
                      </SelectTrigger>
                      <SelectContent className="z-[70] max-h-64">
                        <SelectItem value="__none__">(Unspecified)</SelectItem>
                        {filteredDistrictsForDraft.map((dist) => (
                          <SelectItem key={dist.id} value={dist.name}>
                            {dist.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-[11px]">Postal / Zip Code</Label>
                    <Input
                      value={draft.postalCode}
                      onChange={(e) =>
                        updateDraftField("postalCode", e.target.value)
                      }
                      placeholder="4-digit Zip"
                      className="h-8 text-xs font-mono"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <Label className="text-[11px]">Delivery Address Line</Label>
                  <Input
                    value={draft.addressLine}
                    onChange={(e) =>
                      updateDraftField("addressLine", e.target.value)
                    }
                    placeholder="House, Road, Area, Thana..."
                    className="h-8 text-xs"
                  />
                </div>

                <div className="pt-1 space-y-2">
                  <label className="flex items-center gap-2 text-xs cursor-pointer select-none">
                    <Checkbox
                      checked={draft.differentShippingRecipient}
                      onCheckedChange={(checked) =>
                        updateDraftField(
                          "differentShippingRecipient",
                          Boolean(checked)
                        )
                      }
                    />
                    <span>Ship to a different recipient</span>
                  </label>
                  {draft.differentShippingRecipient && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pl-6">
                      <div className="space-y-1">
                        <Label
                          htmlFor="ai_preview_recipient_name"
                          className="text-[11px]"
                        >
                          Recipient Name
                        </Label>
                        <Input
                          id="ai_preview_recipient_name"
                          value={draft.shippingRecipientName}
                          onChange={(e) =>
                            updateDraftField(
                              "shippingRecipientName",
                              e.target.value
                            )
                          }
                          placeholder="Recipient name"
                          className="h-8 text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label
                          htmlFor="ai_preview_recipient_phone"
                          className="text-[11px]"
                        >
                          Recipient Phone
                        </Label>
                        <Input
                          id="ai_preview_recipient_phone"
                          value={draft.shippingPhone}
                          onChange={(e) =>
                            updateDraftField("shippingPhone", e.target.value)
                          }
                          placeholder="Recipient phone"
                          className="h-8 text-xs font-mono"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Catalog Items Preview & Swapper */}
              <div className="rounded-lg bg-background border p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Extracted Items ({matchedItemCount} matched
                    {unmatchedItemCount > 0
                      ? ` · ${unmatchedItemCount} unmatched`
                      : ""}
                    )
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleAddBlankDraftItem}
                    className="h-7 text-[11px] gap-1 cursor-pointer"
                  >
                    <PackagePlus className="h-3 w-3" />
                    Add Item
                  </Button>
                </div>

                {draft.items.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-2 text-center border border-dashed rounded-md">
                    No product lines detected in the picture(s). You can still add
                    items in the order form after applying.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {draft.items.map((item) => {
                      const selectedCatalogKey =
                        item.matchedVariantId || item.matchedSku || "__unmatched__";

                      return (
                        <div
                          key={item.id}
                          className={cn(
                            "rounded-lg border p-2.5 space-y-2",
                            item.confidence === "unmatched"
                              ? "border-rose-500/40 bg-rose-500/5"
                              : item.confidence === "medium" ||
                                  item.confidence === "low"
                                ? "border-amber-500/40 bg-amber-500/5"
                                : "border-border bg-muted/20"
                          )}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                            <span className="font-medium text-foreground">
                              From image:{" "}
                              <span className="font-semibold">
                                &ldquo;{item.rawText}&rdquo;
                              </span>
                            </span>
                            <div className="flex items-center gap-1.5">
                              <Badge
                                variant="outline"
                                className={cn(
                                  "text-[10px] capitalize",
                                  getConfidenceBadgeClass(item.confidence)
                                )}
                              >
                                {item.confidence}
                              </Badge>
                              <button
                                type="button"
                                onClick={() => handleRemoveDraftItem(item.id)}
                                className="text-muted-foreground hover:text-destructive p-0.5 cursor-pointer"
                                title="Remove item"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          {item.reason && (
                            <p className="text-[11px] text-muted-foreground">
                              {item.reason}
                            </p>
                          )}

                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                            <div className="sm:col-span-7 space-y-1">
                              <Label className="text-[10px] text-muted-foreground">
                                Catalog Product Variant
                              </Label>
                              <Select
                                value={selectedCatalogKey}
                                onValueChange={(val) => {
                                  if (val) handleItemProductChange(item.id, val);
                                }}
                              >
                                <SelectTrigger className="h-8 text-xs w-full bg-background">
                                  <SelectValue placeholder="Choose catalog product..." />
                                </SelectTrigger>
                                <SelectContent className="z-[70] max-h-72">
                                  <SelectItem value="__unmatched__">
                                    -- Unmatched / Skip item --
                                  </SelectItem>
                                  {availableCatalogProducts.map((prod) => {
                                    const key = prod.variant_id || prod.sku;
                                    return (
                                      <SelectItem key={key} value={key}>
                                        {prod.product_name} — {prod.variant_name} (৳
                                        {prod.unit_price}) [{prod.sku}]
                                      </SelectItem>
                                    );
                                  })}
                                </SelectContent>
                              </Select>
                            </div>

                            <div className="sm:col-span-2 space-y-1">
                              <Label className="text-[10px] text-muted-foreground">
                                Qty
                              </Label>
                              <Input
                                type="number"
                                min={1}
                                value={item.quantity}
                                onChange={(e) =>
                                  handleItemQtyChange(
                                    item.id,
                                    Number(e.target.value)
                                  )
                                }
                                className="h-8 text-xs font-mono bg-background"
                              />
                            </div>

                            <div className="sm:col-span-3 space-y-1">
                              <Label className="text-[10px] text-muted-foreground">
                                Unit Price (৳)
                              </Label>
                              <Input
                                type="number"
                                min={0}
                                value={item.unitPrice}
                                onChange={(e) =>
                                  handleItemPriceChange(
                                    item.id,
                                    Number(e.target.value)
                                  )
                                }
                                className="h-8 text-xs font-mono bg-background"
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Metadata, Payment & Notes */}
              <div className="rounded-lg bg-background border p-3 space-y-3">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Channel, Payment, Logistics &amp; Notes
                </p>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="space-y-1">
                    <Label className="text-[11px]">Channel</Label>
                    <Select
                      value={draft.channel || "__none__"}
                      onValueChange={(val) =>
                        updateDraftField(
                          "channel",
                          (!val || val === "__none__"
                            ? ""
                            : val) as NormalizedExtractedOrder["channel"]
                        )
                      }
                    >
                      <SelectTrigger className="h-8 text-xs w-full">
                        <SelectValue placeholder="Channel" />
                      </SelectTrigger>
                      <SelectContent className="z-[70]">
                        <SelectItem value="__none__">(Keep current)</SelectItem>
                        <SelectItem value="whatsapp">WhatsApp</SelectItem>
                        <SelectItem value="facebook">Facebook</SelectItem>
                        <SelectItem value="phone">Phone</SelectItem>
                        <SelectItem value="walk_in">Walk-in</SelectItem>
                        <SelectItem value="admin">Admin</SelectItem>
                        <SelectItem value="web">Web</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-[11px]">Web Ref Code</Label>
                    <Input
                      value={draft.refCode}
                      onChange={(e) =>
                        updateDraftField("refCode", e.target.value)
                      }
                      placeholder="e.g. W-7391"
                      className="h-8 text-xs font-mono"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-[11px]">Payment Method</Label>
                    <Select
                      value={draft.method || "__none__"}
                      onValueChange={(val) =>
                        updateDraftField(
                          "method",
                          (!val || val === "__none__"
                            ? ""
                            : val) as NormalizedExtractedOrder["method"]
                        )
                      }
                    >
                      <SelectTrigger className="h-8 text-xs w-full">
                        <SelectValue placeholder="Method" />
                      </SelectTrigger>
                      <SelectContent className="z-[70]">
                        <SelectItem value="__none__">(Keep current)</SelectItem>
                        <SelectItem value="cod">COD</SelectItem>
                        <SelectItem value="bkash">bKash</SelectItem>
                        <SelectItem value="nagad">Nagad</SelectItem>
                        <SelectItem value="rocket">Rocket</SelectItem>
                        <SelectItem value="bank_transfer">Bank Transfer</SelectItem>
                        <SelectItem value="cash">Cash</SelectItem>
                        <SelectItem value="card">Card</SelectItem>
                        <SelectItem value="credit_terms">Credit Terms</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-[11px]">Courier</Label>
                    <Select
                      value={
                        draft.courierName
                          ? (BANGLADESH_COURIERS as readonly string[]).includes(
                              draft.courierName
                            )
                            ? draft.courierName
                            : "__custom__"
                          : "__none__"
                      }
                      onValueChange={(val) => {
                        if (!val || val === "__none__") {
                          updateDraftField("courierName", "");
                        } else if (val !== "__custom__") {
                          updateDraftField("courierName", val);
                        }
                      }}
                    >
                      <SelectTrigger className="h-8 text-xs w-full">
                        <SelectValue placeholder="Courier" />
                      </SelectTrigger>
                      <SelectContent className="z-[70]">
                        <SelectItem value="__none__">(Unspecified)</SelectItem>
                        {BANGLADESH_COURIERS.map((c) => (
                          <SelectItem key={c} value={c}>
                            {c}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="space-y-1">
                    <Label className="text-[11px]">Advance Paid (৳)</Label>
                    <Input
                      type="number"
                      min={0}
                      value={draft.advancePaid ?? ""}
                      onChange={(e) =>
                        updateDraftField(
                          "advancePaid",
                          e.target.value === "" ? null : Number(e.target.value)
                        )
                      }
                      placeholder="None"
                      className="h-8 text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px]">Delivery Charge (৳)</Label>
                    <Input
                      type="number"
                      min={0}
                      value={draft.shippingTotal ?? ""}
                      onChange={(e) =>
                        updateDraftField(
                          "shippingTotal",
                          e.target.value === "" ? null : Number(e.target.value)
                        )
                      }
                      placeholder="Not specified"
                      className="h-8 text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px]">Discount (৳)</Label>
                    <Input
                      type="number"
                      min={0}
                      value={draft.discountTotal ?? ""}
                      onChange={(e) =>
                        updateDraftField(
                          "discountTotal",
                          e.target.value === "" ? null : Number(e.target.value)
                        )
                      }
                      placeholder="None"
                      className="h-8 text-xs font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <Label className="text-[11px]">Customer Note</Label>
                    <Input
                      value={draft.customerNote}
                      onChange={(e) =>
                        updateDraftField("customerNote", e.target.value)
                      }
                      placeholder="None"
                      className="h-8 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px]">Delivery Note</Label>
                    <Input
                      value={draft.deliveryNote}
                      onChange={(e) =>
                        updateDraftField("deliveryNote", e.target.value)
                      }
                      placeholder="None"
                      className="h-8 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px]">Packaging Note</Label>
                    <Input
                      value={draft.packagingNote}
                      onChange={(e) =>
                        updateDraftField("packagingNote", e.target.value)
                      }
                      placeholder="None"
                      className="h-8 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px]">Internal Staff Note</Label>
                    <Input
                      value={draft.staffNote}
                      onChange={(e) =>
                        updateDraftField("staffNote", e.target.value)
                      }
                      placeholder="TrxID / internal context"
                      className="h-8 text-xs"
                    />
                  </div>
                </div>
              </div>

              {/* Apply Options */}
              <div className="rounded-lg bg-background border p-3 space-y-2.5">
                <label className="flex items-center justify-between gap-3 cursor-pointer select-none">
                  <div>
                    <p className="text-xs font-medium text-foreground">
                      Only fill empty fields
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Keep any fields you already entered untouched and populate only
                      blank fields.
                    </p>
                  </div>
                  <Checkbox
                    checked={onlyFillEmpty}
                    onCheckedChange={(checked) =>
                      setOnlyFillEmpty(Boolean(checked))
                    }
                  />
                </label>

                {existingItemCount > 0 && (
                  <div className="pt-2 border-t flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-foreground font-medium">
                      Order already has {existingItemCount} item(s):
                    </span>
                    <div className="inline-flex rounded-lg border bg-muted/40 p-0.5">
                      <button
                        type="button"
                        onClick={() => setItemMergeMode("append")}
                        className={cn(
                          "px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer",
                          itemMergeMode === "append"
                            ? "bg-background text-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                      >
                        Append extracted
                      </button>
                      <button
                        type="button"
                        onClick={() => setItemMergeMode("replace")}
                        className={cn(
                          "px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer",
                          itemMergeMode === "replace"
                            ? "bg-background text-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                      >
                        Replace existing
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <ResponsiveDialogFooter className="px-4 py-3 sm:px-6 border-t bg-card shrink-0 flex-row items-center justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
            disabled={isExtracting}
            className="cursor-pointer"
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant={draft ? "outline" : "default"}
            size="sm"
            onClick={handleExtract}
            disabled={isExtracting || isPreparingFiles || !canExtract}
            className={cn(
              "h-9 sm:h-8 cursor-pointer",
              !draft && "bg-amber-600 hover:bg-amber-700 text-white"
            )}
          >
            {isExtracting ? (
              <Loader2 aria-hidden="true" className="h-3.5 w-3.5 mr-1.5 animate-spin" />
            ) : (
              <Sparkles aria-hidden="true" className="h-3.5 w-3.5 mr-1.5" />
            )}
            {isExtracting
              ? "Extracting..."
              : draft
                ? "Re-extract"
                : "Extract Order Details"}
          </Button>
          {draft && (
            <Button
              type="button"
              size="sm"
              onClick={handleApply}
              className="h-9 sm:h-8 bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
            >
              <Check aria-hidden="true" className="h-3.5 w-3.5 mr-1.5" />
              Apply to Order Form
            </Button>
          )}
        </ResponsiveDialogFooter>
    </>
  );
}
