"use client";

import * as React from "react";
import {
  Sparkles,
  Languages,
  Search,
  Wand2,
  Image as ImageIcon,
  Check,
  AlertCircle,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import {
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
} from "@/components/ui/responsive-dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { generateProductCopyAction } from "@/actions/ai-product";
import {
  type GeminiProductCopyInput,
  type GeminiProductCopyMode,
  type GeneratedProductCopy,
} from "@/lib/gemini/product-copy";
import { cn } from "@/lib/utils";

interface GeminiProductAssistantDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionKey?: number;
  initialMode?: GeminiProductCopyMode;
  isEditMode: boolean;
  currentContext: Omit<GeminiProductCopyInput, "mode" | "merchantNotes">;
  onApply: (
    generated: GeneratedProductCopy,
    options: { onlyFillEmpty: boolean }
  ) => void;
}

const MODE_OPTIONS: Array<{
  value: GeminiProductCopyMode;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    value: "full",
    label: "Full Listing (EN + বাংলা)",
    description: "Titles, summaries, Markdown descriptions, specs & SEO",
    icon: Wand2,
  },
  {
    value: "translate",
    label: "Translate & Localize",
    description: "Sync English and Bangladeshi Bengali copy faithfully",
    icon: Languages,
  },
  {
    value: "seo",
    label: "SEO & Alt-Text Boost",
    description: "Meta title, meta description & accessible photo alt text",
    icon: Search,
  },
];

function GeminiProductAssistantBody({
  initialMode,
  isEditMode,
  currentContext,
  onApply,
  onClose,
}: {
  initialMode: GeminiProductCopyMode;
  isEditMode: boolean;
  currentContext: Omit<GeminiProductCopyInput, "mode" | "merchantNotes">;
  onApply: (
    generated: GeneratedProductCopy,
    options: { onlyFillEmpty: boolean }
  ) => void;
  onClose: () => void;
}) {
  const [mode, setMode] = React.useState<GeminiProductCopyMode>(initialMode);
  const [merchantNotes, setMerchantNotes] = React.useState("");
  const [onlyFillEmpty, setOnlyFillEmpty] = React.useState(isEditMode);
  const [isGenerating, setIsGenerating] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [isMissingKey, setIsMissingKey] = React.useState(false);
  const [preview, setPreview] = React.useState<GeneratedProductCopy | null>(null);
  const [metaInfo, setMetaInfo] = React.useState<{
    model?: string;
    usedImage: boolean;
    totalTokens?: number;
  } | null>(null);

  const handleGenerate = async () => {
    setIsGenerating(true);
    setErrorMessage(null);
    setIsMissingKey(false);

    try {
      const result = await generateProductCopyAction({
        ...currentContext,
        mode,
        merchantNotes,
      });

      if (!result.success || !result.data) {
        setErrorMessage(result.error || "Failed to generate product copy.");
        setIsMissingKey(result.code === "MISSING_API_KEY");
        return;
      }

      setPreview(result.data);
      setMetaInfo({
        model: result.model,
        usedImage: Boolean(result.usedImage),
        totalTokens: result.totalTokens,
      });
      toast.success("Gemini generated bilingual product copy preview.");
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : "Unexpected error calling Gemini."
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const handleApply = () => {
    if (!preview) return;
    onApply(preview, { onlyFillEmpty });
    onClose();
  };

  return (
    <>
      <div className="space-y-4 overflow-y-auto pr-1 py-1">
        {/* Mode Selector */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {MODE_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = mode === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => setMode(opt.value)}
                className={cn(
                  "text-left rounded-xl border p-3 transition-colors cursor-pointer",
                  active
                    ? "border-amber-500 bg-amber-500/10"
                    : "border-border bg-card hover:bg-muted/50"
                )}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Icon className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>{opt.label}</span>
                </div>
                <p className="text-[11px] text-muted-foreground mt-1 leading-snug">
                  {opt.description}
                </p>
              </button>
            );
          })}
        </div>

        {/* Primary Image Attachment Status */}
        {currentContext.imageUrl ? (
          <div className="flex items-center gap-3 rounded-xl border border-border bg-muted/30 p-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={currentContext.imageUrl}
              alt="Primary product reference"
              className="h-11 w-11 rounded-lg object-cover border border-border shrink-0"
            />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-foreground flex items-center gap-1.5">
                <ImageIcon className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Multimodal visual context attached</span>
              </p>
              <p className="text-[11px] text-muted-foreground truncate">
                Gemini will inspect the primary product photo to tailor copy & alt text.
              </p>
            </div>
          </div>
        ) : null}

        {/* Merchant Notes */}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-foreground block">
            Merchant Notes / Key Selling Points (Optional)
          </label>
          <Textarea
            rows={2}
            value={merchantNotes}
            onChange={(e) => setMerchantNotes(e.target.value)}
            placeholder="e.g. Fresh winter harvest from Jhenaidah, charcoal-fired copper pan, zero sugar added, packed in airtight food-grade jar..."
            className="text-xs leading-relaxed"
          />
        </div>

        {/* Fill Strategy Toggle */}
        <label className="flex items-center justify-between gap-3 rounded-xl border border-border bg-muted/20 px-3 py-2.5 cursor-pointer">
          <div>
            <p className="text-xs font-medium text-foreground">
              Only fill empty fields
            </p>
            <p className="text-[11px] text-muted-foreground">
              Keep existing text untouched and only populate blank fields.
            </p>
          </div>
          <input
            type="checkbox"
            checked={onlyFillEmpty}
            onChange={(e) => setOnlyFillEmpty(e.target.checked)}
            className="h-4 w-4 rounded border-border text-amber-600 focus:ring-amber-500 cursor-pointer"
          />
        </label>

        {/* Error / Missing Key Banner */}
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
                to{" "}
                <code className="px-1 py-0.5 rounded bg-muted font-mono">.env</code>{" "}
                and restart Next.js.
              </p>
            )}
          </div>
        )}

        {/* Generated Preview */}
        {preview && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                <Check className="h-3.5 w-3.5" />
                Generated Preview Ready
              </span>
              <div className="flex items-center gap-1.5">
                {metaInfo?.model && (
                  <Badge variant="outline" className="text-[10px] font-mono">
                    {metaInfo.model}
                  </Badge>
                )}
                {metaInfo?.usedImage && (
                  <Badge variant="outline" className="text-[10px]">
                    Vision Used
                  </Badge>
                )}
                {typeof metaInfo?.totalTokens === "number" && (
                  <Badge variant="outline" className="text-[10px] font-mono">
                    {metaInfo.totalTokens} tokens
                  </Badge>
                )}
              </div>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2 text-xs">
              <div className="rounded-lg bg-background border border-border p-2.5 space-y-1">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  English Title & Summary
                </p>
                <p className="font-semibold text-foreground">{preview.name}</p>
                <p className="text-[11px] text-muted-foreground">{preview.summary}</p>
              </div>

              <div className="rounded-lg bg-background border border-border p-2.5 space-y-1">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  বাংলা নাম ও সংক্ষিপ্ত বিবরণ
                </p>
                <p className="font-semibold text-foreground font-bangla">
                  {preview.nameBn}
                </p>
                <p className="text-[11px] text-muted-foreground font-bangla">
                  {preview.summaryBn}
                </p>
              </div>

              <div className="rounded-lg bg-background border border-border p-2.5 space-y-1 sm:col-span-2">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  SEO Snippet Preview
                </p>
                <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
                  {preview.seoTitle}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {preview.seoDescription}
                </p>
              </div>

              {(preview.imageAltText || preview.grade || preview.origin) && (
                <div className="rounded-lg bg-background border border-border p-2.5 space-y-1 sm:col-span-2 text-[11px] text-muted-foreground">
                  {preview.origin && (
                    <p>
                      <strong className="text-foreground">Origin:</strong>{" "}
                      {preview.origin}
                      {preview.grade ? ` · Grade: ${preview.grade}` : ""}
                    </p>
                  )}
                  {preview.ingredients && (
                    <p>
                      <strong className="text-foreground">Ingredients:</strong>{" "}
                      {preview.ingredients}
                    </p>
                  )}
                  {preview.imageAltText && (
                    <p>
                      <strong className="text-foreground">Photo Alt:</strong>{" "}
                      {preview.imageAltText}
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <ResponsiveDialogFooter className="gap-2 pt-2 border-t border-border">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onClose}
          disabled={isGenerating}
        >
          Close
        </Button>
        <Button
          type="button"
          variant={preview ? "outline" : "default"}
          size="sm"
          onClick={handleGenerate}
          disabled={isGenerating}
          className={cn(
            "cursor-pointer",
            !preview && "bg-amber-600 hover:bg-amber-700 text-white"
          )}
        >
          {isGenerating ? (
            <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
          ) : (
            <Sparkles className="h-3.5 w-3.5 mr-1.5" />
          )}
          {isGenerating
            ? "Generating..."
            : preview
              ? "Regenerate"
              : "Generate with Gemini"}
        </Button>
        {preview && (
          <Button
            type="button"
            size="sm"
            onClick={handleApply}
            className="bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
          >
            <Check className="h-3.5 w-3.5 mr-1.5" />
            Apply to Form
          </Button>
        )}
      </ResponsiveDialogFooter>
    </>
  );
}

export function GeminiProductAssistantDialog({
  open,
  onOpenChange,
  sessionKey = 0,
  initialMode = "full",
  isEditMode,
  currentContext,
  onApply,
}: GeminiProductAssistantDialogProps) {
  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange}>
      <ResponsiveDialogContent size="xl" className="max-h-[90dvh] flex flex-col">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle className="flex items-center gap-2 text-base sm:text-lg">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-400">
              <Sparkles className="h-4 w-4" />
            </span>
            <span>Gemini AI Product Studio</span>
            <Badge
              variant="outline"
              className="text-[10px] font-mono border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
            >
              gemini-4-hydrogen
            </Badge>
          </ResponsiveDialogTitle>
          <ResponsiveDialogDescription className="text-xs">
            Generate structured bilingual (English + বাংলা) product copy, harvest
            specs, SEO metadata, and image alt text using the Gemini Interactions API.
          </ResponsiveDialogDescription>
        </ResponsiveDialogHeader>

        <GeminiProductAssistantBody
          key={`${sessionKey}-${initialMode}`}
          initialMode={initialMode}
          isEditMode={isEditMode}
          currentContext={currentContext}
          onApply={onApply}
          onClose={() => onOpenChange(false)}
        />
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
