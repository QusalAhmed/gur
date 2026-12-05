"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { getSiteUrl } from "@/lib/site-url";
import {
  ArrowLeft,
  Save,
  Sparkles,
  UploadCloud,
  Image as ImageIcon,
  Trash2,
  Star,
  Plus,
  Layers,
  Package,
  Sliders,
  RefreshCw,
  Share2,
  Gift,
  Boxes,
  Percent,
  Video,
} from "lucide-react";
import { parseVideoUrl, buildEmbedUrl } from "@/lib/video";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  DbProduct,
  deleteProductImageFromStorage,
} from "@/lib/supabase";
import {
  saveProductAction,
  getAdminProductsAction,
} from "@/actions/products";
import { fetchCategoriesListAction } from "@/actions/categories";
import { ImageUploader, UploadedImage } from "@/components/ui/image-uploader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useSiteSettings } from "@/hooks/use-site-settings";
import { GeminiProductAssistantDialog } from "@/components/admin/gemini-product-assistant-dialog";
import {
  mergeGeneratedProductCopy,
  type GeminiProductCopyMode,
  type GeneratedProductCopy,
} from "@/lib/gemini/product-copy";

interface ProductFormProps {
  initialData?: DbProduct | null;
  mode: "create" | "edit";
}

interface FormVariant {
  id?: string;
  sku: string;
  name: string;
  nameBn?: string;
  pack_type: string;
  net_quantity: number;
  net_unit: string;
  price: number;
  compare_at_price?: number | null;
  stock_status: "in_stock" | "low_stock" | "out_of_stock" | "backorder";
  initial_stock_status?: string;
  track_inventory: boolean;
  low_stock_threshold: number;
  is_default: boolean;
  is_active: boolean;
  is_combo?: boolean;
  combo_items?: Array<{
    component_variant_id: string;
    quantity: number;
    product_name?: string;
    variant_name?: string;
    unit_price?: number;
    weight_grams?: number;
  }>;
}

interface FormImage {
  id?: string;
  storage_path: string;
  public_url?: string;
  alt_text?: string;
  alt_text_bn?: string;
  is_primary: boolean;
  sort_order: number;
  isNew?: boolean;
}

const PUBLISHING_STATUS_OPTIONS = [
  { value: "draft", label: "Draft (Hidden from store)" },
  { value: "active", label: "Active (Visible in catalog)" },
  { value: "archived", label: "Archived (Discontinued)" },
] as const;

const STOCK_STATUS_OPTIONS = [
  { value: "in_stock", label: "In Stock" },
  { value: "low_stock", label: "Low Stock" },
  { value: "out_of_stock", label: "Out of Stock" },
  { value: "backorder", label: "Available on Backorder" },
] as const;

const PACK_TYPES = [
  { value: "jar", label: "Jar" },
  { value: "foil", label: "Foil" },
  { value: "bottle", label: "Bottle" },
  { value: "box", label: "Box" },
];

const NET_UNITS = [
  { value: "kg", label: "Kilogram (kg)" },
  { value: "g", label: "Gram (g)" },
  { value: "l", label: "Liter (L)" },
  { value: "ml", label: "Milliliter (ml)" },
  { value: "t", label: "Metric Tonne (t)" },
  { value: "pcs", label: "Pieces (pcs)" },
];

export function ProductForm({ initialData, mode }: ProductFormProps) {
  const router = useRouter();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = React.useState("general");
  const [isAiDialogOpen, setIsAiDialogOpen] = React.useState(false);
  const [aiDialogMode, setAiDialogMode] = React.useState<GeminiProductCopyMode>("full");
  const [aiSessionKey, setAiSessionKey] = React.useState(0);
  const openAiDialog = (modeToOpen: GeminiProductCopyMode) => {
    setAiDialogMode(modeToOpen);
    setAiSessionKey((k) => k + 1);
    setIsAiDialogOpen(true);
  };
  const { storeName, currency, currencySymbol } = useSiteSettings();
  const siteOrigin = typeof window !== "undefined" ? window.location.origin : getSiteUrl();

  // General Form State
  const [name, setName] = React.useState(initialData?.name || "");
  const [nameBn, setNameBn] = React.useState(initialData?.name_bn || "");
  const [slug, setSlug] = React.useState(initialData?.slug || "");
  const [isSlugManual, setIsSlugManual] = React.useState(Boolean(initialData?.slug));
  const [categoryId, setCategoryId] = React.useState(initialData?.category_id || "");
  const [status, setStatus] = React.useState<"draft" | "active" | "archived">(
    initialData?.status || "draft"
  );
  const [isFeatured, setIsFeatured] = React.useState(initialData?.is_featured || false);
  const [sortOrder, setSortOrder] = React.useState<number>(initialData?.sort_order ?? 1);
  const [summary, setSummary] = React.useState(initialData?.summary || "");
  const [summaryBn, setSummaryBn] = React.useState(initialData?.summary_bn || "");
  const [description, setDescription] = React.useState(initialData?.description || "");
  const [descriptionBn, setDescriptionBn] = React.useState(initialData?.description_bn || "");

  // Specifications & SEO State
  const [grade, setGrade] = React.useState(initialData?.grade || "");
  const [origin, setOrigin] = React.useState(initialData?.origin || "");
  const [ingredients, setIngredients] = React.useState(initialData?.ingredients || "");
  const [storageInstructions, setStorageInstructions] = React.useState(
    initialData?.storage_instructions || ""
  );
  const [shelfLifeDays, setShelfLifeDays] = React.useState<number | "">(
    initialData?.shelf_life_days ?? ""
  );
  const [taxRate, setTaxRate] = React.useState<number>(initialData?.tax_rate ?? 0);
  const [videoUrl, setVideoUrl] = React.useState(initialData?.video_url || "");
  const [seoTitle, setSeoTitle] = React.useState(initialData?.seo_title || "");
  const [seoDescription, setSeoDescription] = React.useState(
    initialData?.seo_description || ""
  );
  const [googleProductCategory, setGoogleProductCategory] = React.useState(
    initialData?.google_product_category || ""
  );
  const [productType, setProductType] = React.useState(
    initialData?.product_type || ""
  );

  const parsedVideo = React.useMemo(() => parseVideoUrl(videoUrl), [videoUrl]);

  // Variants State
  const [variants, setVariants] = React.useState<FormVariant[]>(() => {
    if (initialData?.variants && initialData.variants.length > 0) {
      const hasDefault = initialData.variants.some((v) => Boolean(v.is_default));
      return initialData.variants.map((v, idx) => ({
        id: v.id,
        sku: v.sku,
        name: v.name,
        nameBn: v.name_bn || "",
        pack_type: PACK_TYPES.some((pt) => pt.value === v.pack_type) ? v.pack_type : "jar",
        net_quantity: Number(v.net_quantity) || 1,
        net_unit: v.net_unit || "kg",
        price: Number(v.price) || 0,
        compare_at_price: v.compare_at_price ? Number(v.compare_at_price) : null,
        stock_status: v.stock_status || "in_stock",
        initial_stock_status: v.stock_status || "in_stock",
        track_inventory: v.track_inventory ?? true,
        low_stock_threshold: Number(v.low_stock_threshold) || 5,
        is_default: Boolean(v.is_default) || (!hasDefault && idx === 0),
        is_active: v.is_active ?? true,
        is_combo: Boolean((v as any).is_combo),
        combo_items: Array.isArray((v as any).combo_items)
          ? (v as any).combo_items.map((ci: any) => ({
              component_variant_id: ci.component_variant_id,
              quantity: Number(ci.quantity) || 1,
              product_name: ci.product_name,
              variant_name: ci.variant_name,
              unit_price: Number(ci.unit_price) || 0,
              weight_grams: ci.weight_grams,
            }))
          : [],
      }));
    }
    // Default initial variant for new products
    return [
      {
        sku: `MOL-${Date.now().toString().slice(-4)}`,
        name: "Standard Pack (1kg)",
        nameBn: "স্ট্যান্ডার্ড প্যাক (১ কেজি)",
        pack_type: "jar",
        net_quantity: 1,
        net_unit: "kg",
        price: 350,
        compare_at_price: null,
        stock_status: "in_stock",
        track_inventory: true,
        low_stock_threshold: 5,
        is_default: true,
        is_active: true,
        is_combo: false,
        combo_items: [],
      },
    ];
  });

  const [deletedVariantIds, setDeletedVariantIds] = React.useState<string[]>([]);

  // Images State via ImageUploader
  const [uploadedImages, setUploadedImages] = React.useState<UploadedImage[]>(() => {
    if (initialData?.images && initialData.images.length > 0) {
      return initialData.images.map((img, idx) => ({
        id: img.id,
        url: img.public_url || img.storage_path,
        path: img.storage_path,
        name: img.alt_text || img.storage_path.split("/").pop() || `Product Photo ${idx + 1}`,
        altText: img.alt_text || "",
        altTextBn: img.alt_text_bn || "",
        isPrimary: img.is_primary ?? idx === 0,
        sortOrder: img.sort_order ?? idx,
        status: "success" as const,
        progress: 100,
      }));
    }
    return [];
  });

  // Derived FormImage[] for compatibility with saveProductWithDetails and live preview
  const images: FormImage[] = React.useMemo(() => {
    return uploadedImages.map((img, idx) => ({
      id: img.id && !img.id.startsWith("local-") && !img.id.startsWith("gallery-") ? img.id : undefined,
      storage_path: img.path || img.url,
      public_url: img.url,
      alt_text: img.altText?.trim() || undefined,
      alt_text_bn: img.altTextBn?.trim() || undefined,
      is_primary: idx === 0 || img.isPrimary === true,
      sort_order: idx,
      isNew: !img.id || img.id.startsWith("local-") || img.id.startsWith("gallery-"),
    }));
  }, [uploadedImages, name]);

  const [deletedImageIds, setDeletedImageIds] = React.useState<string[]>([]);

  const handleImageRemove = (item: UploadedImage) => {
    if (item.id && !item.id.startsWith("local-") && !item.id.startsWith("gallery-")) {
      setDeletedImageIds((prev) => [...prev, item.id]);
    }
    if (item.path) {
      deleteProductImageFromStorage(item.path);
    }
  };

  // Fetch categories via Server Action
  const { data: categories = [] } = useQuery({
    queryKey: ["admin", "categories-list"],
    queryFn: fetchCategoriesListAction,
  });

  // Fetch full catalog products to populate combo component selector
  const { data: catalogProducts = [] } = useQuery({
    queryKey: ["admin", "catalog-products-for-combo"],
    queryFn: getAdminProductsAction,
  });

  const selectableComponentVariants = React.useMemo(() => {
    if (!catalogProducts || !Array.isArray(catalogProducts)) return [];
    const list: Array<{
      variantId: string;
      label: string;
      productName: string;
      variantName: string;
      price: number;
      weightGrams?: number;
      stockStatus: string;
    }> = [];

    for (const p of catalogProducts) {
      if (initialData?.id && p.id === initialData.id) continue;
      if (p.variantList && Array.isArray(p.variantList)) {
        for (const cv of p.variantList) {
          if (!cv.isCombo) {
            list.push({
              variantId: cv.id,
              label: `${p.name} - ${cv.name} (৳${cv.price})`,
              productName: p.name,
              variantName: cv.name,
              price: cv.price,
              weightGrams: cv.weightGrams,
              stockStatus: cv.stockStatus,
            });
          }
        }
      }
    }
    return list;
  }, [catalogProducts, initialData?.id]);

  const handleAddComboComponent = (variantIndex: number, componentVariantId: string) => {
    const comp = selectableComponentVariants.find((c) => c.variantId === componentVariantId);
    if (!comp) return;

    setVariants((prev) =>
      prev.map((v, i) => {
        if (i !== variantIndex) return v;
        const currentItems = v.combo_items || [];
        if (currentItems.some((ci) => ci.component_variant_id === componentVariantId)) {
          toast.info("This product variant is already in the combo.");
          return v;
        }
        const newItems = [
          ...currentItems,
          {
            component_variant_id: comp.variantId,
            quantity: 1,
            product_name: comp.productName,
            variant_name: comp.variantName,
            unit_price: comp.price,
            weight_grams: comp.weightGrams,
          },
        ];
        return { ...v, combo_items: newItems };
      })
    );
  };

  const handleRemoveComboComponent = (variantIndex: number, componentIndex: number) => {
    setVariants((prev) =>
      prev.map((v, i) => {
        if (i !== variantIndex) return v;
        const newItems = (v.combo_items || []).filter((_, idx) => idx !== componentIndex);
        return { ...v, combo_items: newItems };
      })
    );
  };

  const handleUpdateComboComponentQty = (
    variantIndex: number,
    componentIndex: number,
    qty: number
  ) => {
    setVariants((prev) =>
      prev.map((v, i) => {
        if (i !== variantIndex) return v;
        const newItems = (v.combo_items || []).map((ci, idx) => {
          if (idx !== componentIndex) return ci;
          return { ...ci, quantity: Math.max(1, qty) };
        });
        return { ...v, combo_items: newItems };
      })
    );
  };

  const categoryItems = React.useMemo(() => {
    return categories.map((c) => ({
      value: c.id,
      label: `${c.name}${c.name_bn ? ` (${c.name_bn})` : ""}`,
    }));
  }, [categories]);

  // Auto slug generation from Name
  React.useEffect(() => {
    if (!isSlugManual && name.trim()) {
      const generated = name
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, "")
        .trim()
        .replace(/\s+/g, "-");
      queueMicrotask(() => {
        setSlug(generated);
      });
    }
  }, [name, isSlugManual]);

  // Variant Management
  const handleAddVariant = () => {
    const nextIndex = variants.length + 1;
    const newVariant: FormVariant = {
      sku: `MOL-${slug ? slug.toUpperCase().slice(0, 4) : "PACK"}-${nextIndex * 100}G`,
      name: `Variant ${nextIndex}`,
      pack_type: "jar",
      net_quantity: 1,
      net_unit: "kg",
      price: variants[0]?.price || 350,
      stock_status: "in_stock",
      track_inventory: true,
      low_stock_threshold: 5,
      is_default: variants.length === 0,
      is_active: true,
      is_combo: false,
      combo_items: [],
    };
    setVariants((prev) => [...prev, newVariant]);
  };

  const handleRemoveVariant = (index: number) => {
    if (variants.length <= 1) {
      toast.warning("Every catalog product must contain at least one packaging variant for pricing.");
      return;
    }
    const target = variants[index];
    if (target.id) {
      setDeletedVariantIds((prev) => [...prev, target.id!]);
    }
    setVariants((prev) => {
      const remaining = prev.filter((_, i) => i !== index);
      if (target.is_default && remaining.length > 0) {
        remaining[0].is_default = true;
      }
      return remaining;
    });
  };

  const handleUpdateVariant = (
    index: number,
    field: keyof FormVariant,
    value: FormVariant[keyof FormVariant]
  ) => {
    setVariants((prev) =>
      prev.map((v, i) => {
        if (i !== index) return v;
        if (field === "is_default" && value === true) {
          // Only one default variant allowed
          return { ...v, is_default: true };
        }
        return { ...v, [field]: value };
      }).map((v, i) => (field === "is_default" && value === true && i !== index ? { ...v, is_default: false } : v))
    );
  };

  // Save Mutation
  const saveMutation = useMutation({
    mutationFn: async (submitStatus?: "draft" | "active" | "archived") => {
      if (!name.trim()) {
        throw new Error("Product name is required.");
      }
      if (!slug.trim()) {
        throw new Error("URL slug is required.");
      }
      if (variants.length === 0) {
        throw new Error("Please add at least one product variant.");
      }

      const finalStatus = submitStatus || status;

      // Sanitize variants before sending:
      // If compare_at_price <= price, clear it so it doesn't violate database constraint
      const sanitizedVariants = variants.map((v) => {
        const p = Number(v.price) || 0;
        const cp = v.compare_at_price ? Number(v.compare_at_price) : null;
        return {
          ...v,
          price: p,
          compare_at_price: cp !== null && cp > p ? cp : null,
          initial_stock_status: v.initial_stock_status,
          stock_status_changed:
            v.initial_stock_status !== undefined && v.stock_status !== v.initial_stock_status,
          is_combo: Boolean(v.is_combo),
          combo_items: v.is_combo
            ? (v.combo_items || []).map((ci, idx) => ({
                component_variant_id: ci.component_variant_id,
                quantity: Number(ci.quantity) || 1,
                sort_order: idx,
              }))
            : [],
        };
      });

      // Validate combo variants have at least one component before saving
      for (const v of sanitizedVariants) {
        if (v.is_combo && (!v.combo_items || v.combo_items.length === 0)) {
          throw new Error(`Variant "${v.name}" is marked as a combo but has no component products. Please add at least one component.`);
        }
      }

      const res = await saveProductAction({
        productId: initialData?.id,
        product: {
          name: name.trim(),
          nameBn: nameBn.trim() || undefined,
          slug: slug.trim(),
          category_id: categoryId || null,
          status: finalStatus,
          summary: summary.trim() || undefined,
          summaryBn: summaryBn.trim() || undefined,
          description: description.trim() || undefined,
          descriptionBn: descriptionBn.trim() || undefined,
          grade: grade.trim() || undefined,
          origin: origin.trim() || undefined,
          ingredients: ingredients.trim() || undefined,
          storage_instructions: storageInstructions.trim() || undefined,
          shelf_life_days: typeof shelfLifeDays === "number" ? shelfLifeDays : undefined,
          tax_rate: taxRate,
          is_featured: isFeatured,
          sort_order: sortOrder,
          video_url: videoUrl.trim() || undefined,
          seo_title: seoTitle.trim() || undefined,
          seo_description: seoDescription.trim() || undefined,
          google_product_category: googleProductCategory.trim() || undefined,
          product_type: productType.trim() || undefined,
        },
        variants: sanitizedVariants,
        images,
        deletedVariantIds,
        deletedImageIds,
      });

      if (!res.success) {
        throw new Error(res.error || "Failed to save product to database.");
      }

      return res;
    },
    onSuccess: () => {
      // Invalidate all related react-query caches
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "catalog-products"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "product"] });
      if (initialData?.id) {
        queryClient.invalidateQueries({ queryKey: ["admin", "product", initialData.id] });
      }
      queryClient.invalidateQueries({ queryKey: ["storefront", "products"] });

      // Refresh Next.js server component router cache
      router.refresh();

      toast.success(`"${name}" has been saved successfully in the catalog database.`);

      setTimeout(() => {
        router.push("/admin/products");
      }, 700);
    },
    onError: (err: Error) => {
      toast.error(err?.message || "Failed to save product to database.");
    },
  });

  return (
    <div className="space-y-6 pb-20">
      {/* Sticky Header with Actions */}
      <div className="sticky top-0 z-30 -mx-4 sm:-mx-6 px-4 sm:px-6 py-3.5 bg-background/90 backdrop-blur-md border-b border-border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-3">
          <Button
            variant="ghost"
            size="icon"
            asChild
            className="h-9 w-9 rounded-lg hover:bg-muted"
          >
            <Link href="/products" title="Back to products list">
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight text-foreground">
                {mode === "create" ? "New Product" : `Edit: ${name || initialData?.name}`}
              </h1>
              <Badge
                variant="outline"
                className={`capitalize text-xs font-semibold ${
                  status === "active"
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30"
                    : status === "draft"
                    ? "bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30"
                    : "bg-destructive/15 text-destructive border-destructive/30"
                }`}
              >
                {status}
              </Badge>
              {isFeatured && (
                <Badge className="bg-amber-500 text-white text-[10px] h-5 px-1.5 shadow-xs">
                  <Star className="h-2.5 w-2.5 mr-1 fill-white" /> Featured
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {mode === "create"
                ? "Configure catalog metadata, upload images, and set package pricing"
                : `Product ID: ${initialData?.id || ""}`}
            </p>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => openAiDialog("full")}
            className="h-9 border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 cursor-pointer"
          >
            <Sparkles className="h-3.5 w-3.5 mr-1.5" />
            Gemini AI Studio
          </Button>

          <Button variant="outline" size="sm" asChild className="h-9">
            <Link href="/products">Cancel</Link>
          </Button>

          {status !== "active" && (
            <Button
              variant="outline"
              size="sm"
              disabled={saveMutation.isPending}
              onClick={() => saveMutation.mutate("draft")}
              className="h-9 cursor-pointer"
            >
              Save Draft
            </Button>
          )}

          <Button
            size="sm"
            disabled={saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
            className="bg-amber-600 hover:bg-amber-700 text-white shadow-xs h-9 cursor-pointer"
          >
            {saveMutation.isPending ? (
              <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
            ) : (
              <Save className="h-4 w-4 mr-2" />
            )}
            {mode === "create"
              ? status === "active"
                ? "Publish Product"
                : "Save Product"
              : "Save Changes"}
          </Button>
        </div>
      </div>

      {/* Main Tabs Navigation */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full space-y-6">
        <TabsList className="grid grid-cols-4 w-full max-w-2xl bg-muted/70 p-1">
          <TabsTrigger value="general" className="text-xs sm:text-sm flex items-center gap-1.5">
            <Package className="h-4 w-4" />
            <span>General</span>
          </TabsTrigger>
          <TabsTrigger value="media" className="text-xs sm:text-sm flex items-center gap-1.5">
            <ImageIcon className="h-4 w-4" />
            <span>Media ({images.length})</span>
          </TabsTrigger>
          <TabsTrigger value="variants" className="text-xs sm:text-sm flex items-center gap-1.5">
            <Layers className="h-4 w-4" />
            <span>Variants ({variants.length})</span>
          </TabsTrigger>
          <TabsTrigger value="specs" className="text-xs sm:text-sm flex items-center gap-1.5">
            <Sliders className="h-4 w-4" />
            <span>Specs & SEO</span>
          </TabsTrigger>
        </TabsList>

        {/* ── TAB 1: GENERAL INFO ──────────────────────────────────────────────── */}
        <TabsContent value="general" className="space-y-6">
          <div className="grid gap-6 md:grid-cols-3">
            {/* Left 2 Cols: Main Details */}
            <div className="md:col-span-2 space-y-6">
              <Card className="border shadow-xs">
                <CardHeader>
                  <CardTitle className="text-base font-semibold">Product Title & Slug</CardTitle>
                  <CardDescription className="text-xs">
                    Define the core display name and public URL slug for this product.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <label className="text-xs font-medium text-foreground block mb-1.5">
                      Product Name (English) <span className="text-destructive">*</span>
                    </label>
                    <Input
                      placeholder="e.g. Pure Artisanal Date Palm Molasses (Khejur Gur)"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="h-10 text-sm"
                      required
                    />
                  </div>

                  <div>
                    <label className="text-xs font-medium text-foreground block mb-1.5">
                      Product Name (Bangla / বাংলা নাম)
                    </label>
                    <Input
                      placeholder="e.g. খাঁটি ঝোলা খেজুর গুড়"
                      value={nameBn}
                      onChange={(e) => setNameBn(e.target.value)}
                      className="h-10 text-sm font-bangla"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-xs font-medium text-foreground">
                        URL Slug <span className="text-destructive">*</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setIsSlugManual(false);
                          const generated = name
                            .toLowerCase()
                            .replace(/[^a-z0-9\s-]/g, "")
                            .trim()
                            .replace(/\s+/g, "-");
                          setSlug(generated);
                        }}
                        className="text-[11px] text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <Sparkles className="h-3 w-3" /> Auto-generate from title
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-muted-foreground px-2.5 py-2 bg-muted/60 border border-border rounded-md select-none shrink-0">
                        /products/
                      </span>
                      <Input
                        value={slug}
                        onChange={(e) => {
                          setIsSlugManual(true);
                          setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""));
                        }}
                        placeholder="pure-date-palm-molasses"
                        className="h-10 text-sm font-mono"
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Descriptions */}
              <Card className="border shadow-xs">
                <CardHeader className="flex flex-row items-start justify-between gap-3">
                  <div>
                    <CardTitle className="text-base font-semibold">Summary & Description</CardTitle>
                    <CardDescription className="text-xs">
                      Engaging copy displayed in storefront listings and customer details.
                    </CardDescription>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => openAiDialog("full")}
                    className="h-8 text-xs text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 shrink-0 cursor-pointer"
                  >
                    <Sparkles className="h-3.5 w-3.5 mr-1" />
                    Generate EN & বাংলা
                  </Button>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <label className="text-xs font-medium text-foreground block mb-1.5">
                      Short Summary (English)
                    </label>
                    <Input
                      placeholder="e.g. Freshly tapped seasonal date palm molasses from Jessore"
                      value={summary}
                      onChange={(e) => setSummary(e.target.value)}
                      className="h-10 text-sm"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-medium text-foreground block mb-1.5">
                      Short Summary (Bangla)
                    </label>
                    <Input
                      placeholder="e.g. যশোরের খাঁটি ও প্রাকৃতিক শিউলি গাছিদের তৈরি খেজুরের ঝোলা গুড়"
                      value={summaryBn}
                      onChange={(e) => setSummaryBn(e.target.value)}
                      className="h-10 text-sm font-bangla"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-medium text-foreground block mb-1.5">
                      Full Description (Markdown supported)
                    </label>
                    <Textarea
                      rows={6}
                      placeholder="Detailed product story, harvest notes, taste notes, and culinary uses..."
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      className="text-sm leading-relaxed"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-medium text-foreground block mb-1.5">
                      Full Description (Bangla / বিস্তারিত বিবরণ)
                    </label>
                    <Textarea
                      rows={4}
                      placeholder="বিস্তারিত বিবরণ..."
                      value={descriptionBn}
                      onChange={(e) => setDescriptionBn(e.target.value)}
                      className="text-sm leading-relaxed font-bangla"
                    />
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Right 1 Col: Status & Organization */}
            <div className="space-y-6">
              <Card className="border shadow-xs">
                <CardHeader>
                  <CardTitle className="text-base font-semibold">Catalog Organization</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <label className="text-xs font-medium text-foreground block mb-1.5">
                      Publishing Status
                    </label>
                    <Select
                      items={PUBLISHING_STATUS_OPTIONS}
                      value={status}
                      onValueChange={(val) => {
                        if (val) setStatus(val as "draft" | "active" | "archived");
                      }}
                    >
                      <SelectTrigger className="w-full h-10">
                        <SelectValue placeholder="Select Publishing Status">
                          {(val) => {
                            const found = PUBLISHING_STATUS_OPTIONS.find((opt) => opt.value === val);
                            return found ? (
                              <span className="flex items-center gap-2">
                                <span
                                  className={cn(
                                    "size-2 rounded-full",
                                    val === "active" && "bg-emerald-500",
                                    val === "draft" && "bg-amber-500",
                                    val === "archived" && "bg-slate-400"
                                  )}
                                />
                                <span>{found.label}</span>
                              </span>
                            ) : (
                              "Select Status"
                            );
                          }}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {PUBLISHING_STATUS_OPTIONS.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            <div className="flex items-center gap-2">
                              <span
                                className={cn(
                                  "size-2 rounded-full",
                                  opt.value === "active" && "bg-emerald-500",
                                  opt.value === "draft" && "bg-amber-500",
                                  opt.value === "archived" && "bg-slate-400"
                                )}
                              />
                              <span>{opt.label}</span>
                            </div>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div>
                    <label className="text-xs font-medium text-foreground block mb-1.5">
                      Category
                    </label>
                    <Select
                      items={categoryItems}
                      value={categoryId}
                      onValueChange={(val) => setCategoryId(val || "")}
                    >
                      <SelectTrigger className="w-full h-10">
                        <SelectValue placeholder="Select Category">
                          {(val) =>
                            categoryItems.find((c) => c.value === val)?.label || "Select Category"
                          }
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {categoryItems.map((c) => (
                          <SelectItem key={c.value} value={c.value}>
                            {c.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="pt-2 border-t border-border flex items-center justify-between">
                    <div>
                      <p className="text-xs font-semibold text-foreground">Featured Product</p>
                      <p className="text-[11px] text-muted-foreground">
                        Showcase on storefront homepage carousel
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      id="isFeatured"
                      checked={isFeatured}
                      onChange={(e) => setIsFeatured(e.target.checked)}
                      className="h-4 w-4 rounded border-border text-amber-600 focus:ring-amber-500 cursor-pointer"
                    />
                  </div>

                  {/* Storefront Display Order */}
                  <div className="pt-2 border-t border-border">
                    <div className="flex items-center justify-between mb-1.5">
                      <label htmlFor="productSortOrder" className="text-xs font-medium text-foreground">
                        Display Order (Storefront Position)
                      </label>
                      <Badge variant="outline" className="font-mono text-[10px] px-1.5 py-0 border-amber-500/30 text-amber-700 dark:text-amber-300 bg-amber-500/5">
                        #{sortOrder || 1}
                      </Badge>
                    </div>
                    <Input
                      id="productSortOrder"
                      type="number"
                      min={1}
                      step={1}
                      value={sortOrder}
                      onChange={(e) => {
                        const val = parseInt(e.target.value, 10);
                        setSortOrder(isNaN(val) || val < 1 ? 1 : val);
                      }}
                      className="h-10 text-sm bg-background"
                      placeholder="e.g. 1"
                    />
                    <p className="text-[11px] text-muted-foreground mt-1.5 leading-relaxed">
                      Determines which product shows 1st, 2nd, and so on. Other products automatically shift if there is a conflict.
                    </p>
                  </div>
                </CardContent>
              </Card>

              {/* Primary Image Preview Widget */}
              <Card className="border shadow-xs">
                <CardHeader>
                  <CardTitle className="text-sm font-semibold flex items-center justify-between">
                    <span>Primary Thumbnail</span>
                    <button
                      type="button"
                      onClick={() => setActiveTab("media")}
                      className="text-xs text-amber-600 hover:underline"
                    >
                      Manage
                    </button>
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col items-center justify-center p-4">
                  {images.length > 0 ? (
                    <div className="relative w-full aspect-square rounded-xl overflow-hidden bg-muted/40 border border-border flex items-center justify-center group">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={images.find((img) => img.is_primary)?.public_url || images[0].public_url}
                        alt="Primary thumbnail"
                        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                      <Badge className="absolute bottom-2 left-2 bg-black/70 text-white backdrop-blur-xs text-[10px]">
                        Primary Thumbnail
                      </Badge>
                    </div>
                  ) : (
                    <div
                      onClick={() => setActiveTab("media")}
                      className="w-full aspect-square rounded-xl border-2 border-dashed border-border hover:border-amber-500/50 flex flex-col items-center justify-center p-4 text-center cursor-pointer transition-colors bg-muted/20"
                    >
                      <UploadCloud className="h-8 w-8 text-muted-foreground/60 mb-2" />
                      <p className="text-xs font-medium text-foreground">No Images Yet</p>
                      <p className="text-[11px] text-muted-foreground mt-0.5">
                        Click to upload images in the Media tab
                      </p>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>

        {/* ── TAB 2: MEDIA & IMAGEKIT STORAGE ─────────────────────────────────── */}
        <TabsContent value="media" className="space-y-6">
          <Card className="border shadow-xs">
            <CardHeader>
              <CardTitle className="text-base font-semibold">
                Product Media & ImageKit Storage
              </CardTitle>
              <CardDescription className="text-xs">
                Upload product photography directly to{" "}
                <code className="text-amber-600 bg-amber-500/10 px-1 py-0.5 rounded">
                  ImageKit
                </code>{" "}
                CDN media storage. Drag and drop cards to change serial order. The #1 serial image is automatically set as the primary catalog cover.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <ImageUploader
                value={uploadedImages}
                onChange={(newItems) => {
                  setUploadedImages(newItems);
                }}
                multiple={true}
                maxFiles={12}
                
                folder={`products/${slug || initialData?.id || "draft"}`}
                label="Click or drag product images to upload"
                description="Supported formats: JPEG, PNG, WebP, AVIF up to 50MB (files > 5MB auto-compressed). Drag to serialize order. Serial #1 is the primary cover."
                showAltInput={true}
                allowGallery={true}
                onRemove={handleImageRemove}
              />
            </CardContent>
          </Card>

          {/* Product Video Showcase (Optional) */}
          <Card className="border shadow-xs">
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base font-semibold flex items-center gap-2">
                    <Video className="w-4 h-4 text-amber-600" />
                    Product Showcase Video (Optional)
                  </CardTitle>
                  <CardDescription className="text-xs mt-1">
                    Add a YouTube or Vimeo link to show a video at the end of the image carousel. Video will load after initial page render to keep load speed lightning fast.
                  </CardDescription>
                </div>
                {videoUrl && parsedVideo && (
                  <Badge variant="outline" className="text-amber-700 bg-amber-50 border-amber-200">
                    Video Attached
                  </Badge>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <label className="text-xs font-semibold text-foreground">
                  YouTube or Vimeo URL
                </label>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Input
                      placeholder="e.g. https://www.youtube.com/watch?v=... or https://youtu.be/... or https://vimeo.com/..."
                      value={videoUrl}
                      onChange={(e) => setVideoUrl(e.target.value)}
                      className={cn(
                        "pr-9",
                        videoUrl && !parsedVideo && "border-destructive focus-visible:ring-destructive"
                      )}
                    />
                    {videoUrl && (
                      <button
                        type="button"
                        onClick={() => setVideoUrl("")}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground text-xs p-1"
                        title="Clear video URL"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                {videoUrl && !parsedVideo ? (
                  <p className="text-xs text-destructive flex items-center gap-1">
                    Invalid URL. Please enter a valid YouTube or Vimeo video link.
                  </p>
                ) : (
                  <p className="text-[11px] text-muted-foreground">
                    Supported: standard watch URLs, short links (youtu.be), YouTube Shorts, and Vimeo video links.
                  </p>
                )}
              </div>

              {parsedVideo && (
                <div className="space-y-2 pt-2 border-t border-border/60">
                  <div className="flex items-center justify-between max-w-xs sm:max-w-sm">
                    <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                      Video Live Preview ({parsedVideo.provider})
                    </span>
                    <Badge variant="outline" className="text-[11px] font-medium text-amber-700 bg-amber-50 border-amber-200">
                      1:1 Ratio
                    </Badge>
                  </div>
                  <div className="relative aspect-square max-w-xs sm:max-w-sm w-full rounded-2xl overflow-hidden border border-border shadow-xs bg-black">
                    <iframe
                      src={buildEmbedUrl(parsedVideo, { autoplay: false, controls: true })}
                      title="Product Video Preview"
                      className="absolute inset-0 w-full h-full border-0"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                    />
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    1:1 square preview matching the storefront product carousel display.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── TAB 3: VARIANTS & PACK SIZES ────────────────────────────────────── */}
        <TabsContent value="variants" className="space-y-6">
          <Card className="border shadow-xs">
            <CardHeader>
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <CardTitle className="text-base font-semibold">
                    Product Variants & Pack Sizes
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Configure individual package sizes, unit pricing, SKU codes, and stock status.
                  </CardDescription>
                </div>
                <Button
                  size="sm"
                  onClick={handleAddVariant}
                  className="bg-amber-600 hover:bg-amber-700 text-white h-9 cursor-pointer"
                >
                  <Plus className="h-4 w-4 mr-1.5" /> Add Pack Size
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-4">
                {variants.map((v, index) => (
                  <div
                    key={v.id || index}
                    className={`p-4 rounded-xl border transition-all ${
                      v.is_default
                        ? "border-amber-500/50 bg-amber-500/5 shadow-xs"
                        : "border-border bg-card"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-3 pb-2 border-b border-border/70">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-foreground">
                          Pack #{index + 1}:
                        </span>
                        <span className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                          {v.name || "Untitled Pack"}
                        </span>
                        {v.is_default && (
                          <Badge className="h-4 px-1.5 text-[10px] bg-amber-500 text-white">
                            Default Pricing
                          </Badge>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
                          <input
                            type="radio"
                            name="defaultVariant"
                            checked={v.is_default}
                            onChange={() => handleUpdateVariant(index, "is_default", true)}
                            className="text-amber-600 focus:ring-amber-500 cursor-pointer"
                          />
                          <span>Set as Default</span>
                        </label>
                        <Button
                          variant="ghost"
                          size="icon"
                          disabled={variants.length <= 1}
                          onClick={() => handleRemoveVariant(index)}
                          className="h-7 w-7 text-destructive hover:bg-destructive/10"
                          title="Remove variant"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      {/* Variant Name */}
                      <div>
                        <label className="text-[11px] font-medium text-foreground block mb-1">
                          Pack Name <span className="text-destructive">*</span>
                        </label>
                        <Input
                          value={v.name}
                          onChange={(e) => handleUpdateVariant(index, "name", e.target.value)}
                          placeholder="e.g. 1kg Plastic Jar"
                          className="h-9 text-xs"
                        />
                      </div>

                      {/* SKU */}
                      <div>
                        <label className="text-[11px] font-medium text-foreground block mb-1">
                          SKU <span className="text-destructive">*</span>
                        </label>
                        <Input
                          value={v.sku}
                          onChange={(e) =>
                            handleUpdateVariant(
                              index,
                              "sku",
                              e.target.value.toUpperCase().replace(/[^A-Z0-9._-]/g, "")
                            )
                          }
                          placeholder="MOL-1KG-JAR"
                          className="h-9 text-xs font-mono"
                        />
                      </div>

                      {/* Pack Type */}
                      <div>
                        <label className="text-[11px] font-medium text-foreground block mb-1">
                          Package Type
                        </label>
                        <Select
                          value={v.pack_type}
                          onValueChange={(val) => {
                            if (val) handleUpdateVariant(index, "pack_type", val);
                          }}
                        >
                          <SelectTrigger className="h-9 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {PACK_TYPES.map((pt) => (
                              <SelectItem key={pt.value} value={pt.value}>
                                {pt.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      {/* Net Quantity & Unit */}
                      <div>
                        <label className="text-[11px] font-medium text-foreground block mb-1">
                          Net Weight / Volume
                        </label>
                        <div className="flex items-center gap-1.5">
                          <Input
                            type="number"
                            step="any"
                            min="0.01"
                            value={v.net_quantity}
                            onChange={(e) =>
                              handleUpdateVariant(
                                index,
                                "net_quantity",
                                parseFloat(e.target.value) || 0
                              )
                            }
                            className="h-9 text-xs w-20"
                          />
                          <Select
                            value={v.net_unit}
                            onValueChange={(val) => {
                              if (val) handleUpdateVariant(index, "net_unit", val);
                            }}
                          >
                            <SelectTrigger className="h-9 text-xs flex-1">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {NET_UNITS.map((u) => (
                                <SelectItem key={u.value} value={u.value}>
                                  {u.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>

                      {/* Unit Price */}
                      <div>
                        <label className="text-[11px] font-medium text-foreground block mb-1">
                          Price ({currency} {currencySymbol}) <span className="text-destructive">*</span>
                        </label>
                        <Input
                          type="number"
                          min="0"
                          value={v.price}
                          onChange={(e) =>
                            handleUpdateVariant(
                              index,
                              "price",
                              parseFloat(e.target.value) || 0
                            )
                          }
                          placeholder="350"
                          className="h-9 text-xs font-semibold"
                        />
                      </div>

                      {/* Compare at Price */}
                      <div>
                        <label className="text-[11px] font-medium text-foreground block mb-1">
                          Compare-at Price ({currencySymbol})
                        </label>
                        <Input
                          type="number"
                          min="0"
                          value={v.compare_at_price ?? ""}
                          onChange={(e) =>
                            handleUpdateVariant(
                              index,
                              "compare_at_price",
                              e.target.value ? parseFloat(e.target.value) : null
                            )
                          }
                          placeholder="Original strike-through price"
                          className="h-9 text-xs"
                        />
                      </div>

                      {/* Stock Status */}
                      <div>
                        <label className="text-[11px] font-medium text-foreground block mb-1">
                          Stock Status
                        </label>
                        <Select
                          items={STOCK_STATUS_OPTIONS}
                          value={v.stock_status}
                          onValueChange={(val) => {
                            if (val) handleUpdateVariant(index, "stock_status", val);
                          }}
                        >
                          <SelectTrigger className="w-full h-9 text-xs">
                            <SelectValue>
                              {(val) =>
                                STOCK_STATUS_OPTIONS.find((s) => s.value === val)?.label || "In Stock"
                              }
                            </SelectValue>
                          </SelectTrigger>
                          <SelectContent>
                            {STOCK_STATUS_OPTIONS.map((st) => (
                              <SelectItem key={st.value} value={st.value}>
                                {st.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      {/* Low Stock Threshold */}
                      <div>
                        <label className="text-[11px] font-medium text-foreground block mb-1">
                          Low Stock Alert Threshold
                        </label>
                        <Input
                          type="number"
                          min="0"
                          value={v.low_stock_threshold}
                          onChange={(e) =>
                            handleUpdateVariant(
                              index,
                              "low_stock_threshold",
                              parseInt(e.target.value) || 0
                            )
                          }
                          className="h-9 text-xs"
                        />
                      </div>
                    </div>

                    {/* ── Combo Offer Toggle & Configuration ── */}
                    <div className="mt-4 pt-3.5 border-t border-border/70">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Gift className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                          <span className="text-xs font-bold text-foreground">
                            Combo / Bundle Offer (কম্বো অফার)
                          </span>
                          {v.is_combo && (
                            <Badge className="h-4 px-1.5 text-[10px] bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30">
                              Active Combo
                            </Badge>
                          )}
                        </div>

                        <label className="flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(v.is_combo)}
                            onChange={(e) => {
                              handleUpdateVariant(index, "is_combo", e.target.checked);
                            }}
                            className="rounded border-border text-amber-600 focus:ring-amber-500 h-4 w-4 cursor-pointer"
                          />
                          <span>This pack is a Combo of multiple products</span>
                        </label>
                      </div>

                      {v.is_combo && (
                        <div className="mt-3 p-3.5 rounded-lg bg-amber-500/5 border border-amber-500/25 space-y-3.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="text-muted-foreground">
                              Select products included in this combo. Stock and checklist will be calculated automatically.
                            </span>
                            <span className="font-medium text-amber-700 dark:text-amber-400 flex items-center gap-1">
                              <Boxes className="h-3.5 w-3.5" />
                              Virtual Stock (Tied to components)
                            </span>
                          </div>

                          {/* Component Selector */}
                          <div className="flex flex-wrap items-center gap-2">
                            <Select
                              onValueChange={(val: any) => {
                                if (typeof val === "string" && val) handleAddComboComponent(index, val);
                              }}
                            >
                              <SelectTrigger className="h-8 text-xs flex-1 min-w-[220px] bg-background">
                                <SelectValue placeholder="Add a product to this combo..." />
                              </SelectTrigger>
                              <SelectContent>
                                {selectableComponentVariants.map((scv) => (
                                  <SelectItem key={scv.variantId} value={scv.variantId}>
                                    {scv.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>

                          {/* Components List */}
                          {v.combo_items && v.combo_items.length > 0 ? (
                            <div className="space-y-2">
                              {v.combo_items.map((ci, ciIdx) => {
                                const linePrice = (ci.unit_price || 0) * (ci.quantity || 1);
                                return (
                                  <div
                                    key={ci.component_variant_id || ciIdx}
                                    className="flex items-center justify-between gap-3 p-2.5 bg-background rounded-md border border-border/80 text-xs"
                                  >
                                    <div className="min-w-0 flex-1">
                                      <p className="font-semibold text-foreground truncate">
                                        {ci.product_name || "Product"}
                                      </p>
                                      <p className="text-[11px] text-muted-foreground truncate">
                                        {ci.variant_name || "Variant"} · Unit: ৳{ci.unit_price || 0}
                                      </p>
                                    </div>

                                    <div className="flex items-center gap-2">
                                      <span className="text-[11px] text-muted-foreground">Qty:</span>
                                      <Input
                                        type="number"
                                        min="1"
                                        value={ci.quantity}
                                        onChange={(e) =>
                                          handleUpdateComboComponentQty(
                                            index,
                                            ciIdx,
                                            parseInt(e.target.value) || 1
                                          )
                                        }
                                        className="h-7 w-16 text-center text-xs font-semibold"
                                      />
                                      <span className="w-16 text-right font-medium text-foreground">
                                        ৳{linePrice}
                                      </span>
                                      <Button
                                        variant="ghost"
                                        size="icon"
                                        onClick={() => handleRemoveComboComponent(index, ciIdx)}
                                        className="h-7 w-7 text-destructive hover:bg-destructive/10"
                                        title="Remove component"
                                      >
                                        <Trash2 className="h-3 w-3" />
                                      </Button>
                                    </div>
                                  </div>
                                );
                              })}

                              {/* Combo Math & Savings Summary */}
                              {(() => {
                                const regularTotal = (v.combo_items || []).reduce(
                                  (sum, ci) => sum + (ci.unit_price || 0) * (ci.quantity || 1),
                                  0
                                );
                                const comboPrice = v.price || 0;
                                const savingsAmount = Math.max(0, regularTotal - comboPrice);
                                const savingsPct =
                                  regularTotal > 0
                                    ? Math.round((savingsAmount / regularTotal) * 100)
                                    : 0;

                                return (
                                  <div className="mt-2 pt-2 border-t border-amber-500/20 flex flex-wrap items-center justify-between gap-3 text-xs bg-amber-500/10 p-2.5 rounded-md">
                                    <div className="space-y-0.5">
                                      <div className="flex items-center gap-2">
                                        <span className="text-muted-foreground">Regular Value:</span>
                                        <span className="font-semibold text-foreground">
                                          ৳{regularTotal}
                                        </span>
                                        <span className="text-muted-foreground">| Combo Price:</span>
                                        <span className="font-bold text-amber-600 dark:text-amber-400">
                                          ৳{comboPrice}
                                        </span>
                                      </div>
                                      {savingsAmount > 0 ? (
                                        <div className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                                          Customer saves ৳{savingsAmount} ({savingsPct}% discount)
                                        </div>
                                      ) : (
                                        <div className="text-[11px] text-muted-foreground">
                                          Set your combo price below regular total to offer savings.
                                        </div>
                                      )}
                                    </div>

                                    {regularTotal > comboPrice && v.compare_at_price !== regularTotal && (
                                      <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={() =>
                                          handleUpdateVariant(index, "compare_at_price", regularTotal)
                                        }
                                        className="h-7 text-[11px] bg-background border-amber-500/30 text-amber-700 dark:text-amber-300 hover:bg-amber-500/15"
                                      >
                                        Set Strike-through to ৳{regularTotal}
                                      </Button>
                                    )}
                                  </div>
                                );
                              })()}
                            </div>
                          ) : (
                            <p className="text-xs text-muted-foreground italic py-1">
                              No products added yet. Select products from the dropdown above to define this combo.
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── TAB 4: SPECIFICATIONS & SEO ─────────────────────────────────────── */}
        <TabsContent value="specs" className="space-y-6">
          <div className="grid gap-6 md:grid-cols-2">
            {/* Technical Specifications */}
            <Card className="border shadow-xs">
              <CardHeader>
                <CardTitle className="text-base font-semibold">Technical Specifications</CardTitle>
                <CardDescription className="text-xs">
                  Origin traceability, harvesting grade, storage guidelines, and taxation.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <label className="text-xs font-medium text-foreground block mb-1.5">
                    Molasses Grade
                  </label>
                  <Input
                    placeholder="e.g. First Boil Artisanal, Food Grade, Blackstrap Spec A"
                    value={grade}
                    onChange={(e) => setGrade(e.target.value)}
                    className="h-10 text-sm"
                  />
                </div>

                <div>
                  <label className="text-xs font-medium text-foreground block mb-1.5">
                    Geographic Origin / Production Region
                  </label>
                  <Input
                    placeholder="e.g. Jessore Date Palm Groves / Kushtia Sugar Mill"
                    value={origin}
                    onChange={(e) => setOrigin(e.target.value)}
                    className="h-10 text-sm"
                  />
                </div>

                <div>
                  <label className="text-xs font-medium text-foreground block mb-1.5">
                    Ingredients List
                  </label>
                  <Input
                    placeholder="e.g. 100% Unadulterated Date Palm Sap"
                    value={ingredients}
                    onChange={(e) => setIngredients(e.target.value)}
                    className="h-10 text-sm"
                  />
                </div>

                <div>
                  <label className="text-xs font-medium text-foreground block mb-1.5">
                    Storage Instructions
                  </label>
                  <Input
                    placeholder="e.g. Keep in a dry, cool cellar. Refrigerate after breaking seal."
                    value={storageInstructions}
                    onChange={(e) => setStorageInstructions(e.target.value)}
                    className="h-10 text-sm"
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-medium text-foreground block mb-1.5">
                      Shelf Life (Days)
                    </label>
                    <Input
                      type="number"
                      min="1"
                      placeholder="365"
                      value={shelfLifeDays}
                      onChange={(e) =>
                        setShelfLifeDays(e.target.value ? parseInt(e.target.value) : "")
                      }
                      className="h-10 text-sm"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-medium text-foreground block mb-1.5">
                      VAT / Tax Rate (%)
                    </label>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      max="100"
                      placeholder="0"
                      value={taxRate}
                      onChange={(e) => setTaxRate(parseFloat(e.target.value) || 0)}
                      className="h-10 text-sm"
                    />
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* SEO & Search Preview */}
            <Card className="border shadow-xs">
              <CardHeader className="flex flex-row items-start justify-between gap-3">
                <div>
                  <CardTitle className="text-base font-semibold">SEO & Search Engine Preview</CardTitle>
                  <CardDescription className="text-xs">
                    Customize meta title and description for search engines and social sharing.
                  </CardDescription>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => openAiDialog("seo")}
                  className="h-8 text-xs text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 shrink-0 cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5 mr-1" />
                  Optimize SEO
                </Button>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <label className="text-xs font-medium text-foreground block mb-1.5">
                    SEO Meta Title
                  </label>
                  <Input
                    placeholder={name ? `${name} | ${storeName}` : "Custom SEO Title"}
                    value={seoTitle}
                    onChange={(e) => setSeoTitle(e.target.value)}
                    className="h-10 text-sm"
                  />
                </div>

                <div>
                  <label className="text-xs font-medium text-foreground block mb-1.5">
                    SEO Meta Description
                  </label>
                  <Textarea
                    rows={3}
                    placeholder="Summary description indexed by Google and shared on Facebook..."
                    value={seoDescription}
                    onChange={(e) => setSeoDescription(e.target.value)}
                    className="text-sm"
                  />
                </div>

                {/* Google Search Snippet Preview */}
                <div className="p-4 rounded-xl bg-muted/40 border border-border mt-4">
                  <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider mb-2">
                    Search Result Snippet Preview
                  </p>
                  <div className="space-y-1">
                    <p className="text-xs text-muted-foreground font-mono">
                      {siteOrigin}/products/{slug || "sample-product"}
                    </p>
                    <p className="text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer line-clamp-1">
                      {seoTitle || name || "Product Title Preview"} | {storeName}
                    </p>
                    <p className="text-xs text-muted-foreground line-clamp-2">
                      {seoDescription ||
                        summary ||
                        "Experience the pure rich taste of artisanal molasses produced under strict quality testing. Delivered across Bangladesh."}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Meta / Facebook Catalog Taxonomy */}
            <Card className="border shadow-xs md:col-span-2">
              <CardHeader>
                <div className="flex items-center gap-2">
                  <div className="h-7 w-7 rounded-lg bg-[#1877F2]/10 flex items-center justify-center text-[#1877F2]">
                    <Share2 className="h-4 w-4" />
                  </div>
                  <div>
                    <CardTitle className="text-base font-semibold">
                      Facebook & Meta Catalog Taxonomy
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Enrich Meta Catalog feeds and dynamic product ads with precise Google product categories and hierarchical product types.
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="grid gap-6 md:grid-cols-2">
                  {/* Google Product Category */}
                  <div className="space-y-2">
                    <label className="text-xs font-medium text-foreground block">
                      Google Product Category (<code className="text-[11px] font-mono">google_product_category</code>)
                    </label>
                    <Input
                      placeholder="e.g. Food, Beverages & Tobacco > Food Items > Cooking & Baking Ingredients > Molasses"
                      value={googleProductCategory}
                      onChange={(e) => setGoogleProductCategory(e.target.value)}
                      className="text-xs font-mono h-10"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Helps Meta show your ads to the most relevant audiences searching for food, sweeteners, and molasses.
                    </p>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <span className="text-[11px] text-muted-foreground self-center mr-1">Presets:</span>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="h-6 text-[10px] px-2"
                        onClick={() =>
                          setGoogleProductCategory(
                            "Food, Beverages & Tobacco > Food Items > Cooking & Baking Ingredients > Molasses"
                          )
                        }
                      >
                        Molasses (ID: 5766)
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="h-6 text-[10px] px-2"
                        onClick={() =>
                          setGoogleProductCategory(
                            "Food, Beverages & Tobacco > Food Items > Cooking & Baking Ingredients > Sugar & Sweeteners"
                          )
                        }
                      >
                        Sugar & Sweeteners (ID: 503734)
                      </Button>
                    </div>
                  </div>

                  {/* Merchant Product Type */}
                  <div className="space-y-2">
                    <label className="text-xs font-medium text-foreground block">
                      Product Type (<code className="text-[11px] font-mono">product_type</code>)
                    </label>
                    <Input
                      placeholder="e.g. Food & Beverage > Pantry > Sweeteners > Date Palm Jaggery > Patali Gur"
                      value={productType}
                      onChange={(e) => setProductType(e.target.value)}
                      className="text-xs font-mono h-10"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Defines your store’s category hierarchy to organize catalog product sets and segment ad campaigns.
                    </p>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <span className="text-[11px] text-muted-foreground self-center mr-1">Presets:</span>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="h-6 text-[10px] px-2"
                        onClick={() =>
                          setProductType(
                            "Food & Beverage > Pantry > Sweeteners > Date Palm Jaggery > Patali Gur"
                          )
                        }
                      >
                        Patali Gur
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="h-6 text-[10px] px-2"
                        onClick={() =>
                          setProductType(
                            "Food & Beverage > Pantry > Sweeteners > Specialty Jaggery > Nut Jaggery"
                          )
                        }
                      >
                        Nut Jaggery
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="h-6 text-[10px] px-2"
                        onClick={() =>
                          setProductType(
                            "Food & Beverage > Pantry > Sweeteners > Specialty Jaggery > Coconut Jaggery"
                          )
                        }
                      >
                        Coconut Jaggery
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="h-6 text-[10px] px-2"
                        onClick={() =>
                          setProductType(
                            "Food & Beverage > Pantry > Sweeteners > Liquid Jaggery > Thin Jhola Gur"
                          )
                        }
                      >
                        Liquid Gur
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="h-6 text-[10px] px-2"
                        onClick={() =>
                          setProductType(
                            "Food & Beverage > Pantry > Sweeteners > Liquid Jaggery > Granular Jhola Gur"
                          )
                        }
                      >
                        Grainy Liquid Gur
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="h-6 text-[10px] px-2"
                        onClick={() =>
                          setProductType(
                            "Food & Beverage > Pantry > Sweeteners > Flavored Jaggery > Sandesh Gur"
                          )
                        }
                      >
                        Sandesh / Chocolate Gur
                      </Button>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>

      <GeminiProductAssistantDialog
        open={isAiDialogOpen}
        onOpenChange={setIsAiDialogOpen}
        sessionKey={aiSessionKey}
        initialMode={aiDialogMode}
        isEditMode={mode === "edit"}
        currentContext={{
          name,
          nameBn,
          categoryName:
            categories.find((c) => c.id === categoryId)?.name || "",
          summary,
          summaryBn,
          description,
          descriptionBn,
          grade,
          origin,
          ingredients,
          storageInstructions,
          shelfLifeDays,
          storeName,
          imageUrl:
            images.find((img) => img.is_primary)?.public_url ||
            images[0]?.public_url ||
            "",
        }}
        onApply={(generated: GeneratedProductCopy, options) => {
          const primaryIdx = Math.max(
            0,
            uploadedImages.findIndex((img) => img.isPrimary)
          );
          const prevPrimaryImg = uploadedImages[primaryIdx];
          const snapshot = {
            name,
            nameBn,
            slug,
            isSlugManual,
            summary,
            summaryBn,
            description,
            descriptionBn,
            grade,
            origin,
            ingredients,
            storageInstructions,
            shelfLifeDays,
            seoTitle,
            seoDescription,
            primaryAlt: prevPrimaryImg?.altText || "",
            primaryAltBn: prevPrimaryImg?.altTextBn || "",
          };

          const merged = mergeGeneratedProductCopy(
            {
              name,
              nameBn,
              slug,
              summary,
              summaryBn,
              description,
              descriptionBn,
              grade,
              origin,
              ingredients,
              storageInstructions,
              shelfLifeDays,
              seoTitle,
              seoDescription,
              primaryImageAltText: prevPrimaryImg?.altText || "",
              primaryImageAltTextBn: prevPrimaryImg?.altTextBn || "",
            },
            generated,
            { onlyFillEmpty: options.onlyFillEmpty, isSlugManual }
          );

          setName(merged.name);
          setNameBn(merged.nameBn);
          setSlug(merged.slug);
          setSummary(merged.summary);
          setSummaryBn(merged.summaryBn);
          setDescription(merged.description);
          setDescriptionBn(merged.descriptionBn);
          setGrade(merged.grade);
          setOrigin(merged.origin);
          setIngredients(merged.ingredients);
          setStorageInstructions(merged.storageInstructions);
          setShelfLifeDays(merged.shelfLifeDays);
          setSeoTitle(merged.seoTitle);
          setSeoDescription(merged.seoDescription);

          if (uploadedImages.length > 0) {
            setUploadedImages((prev) =>
              prev.map((img, idx) =>
                idx === primaryIdx
                  ? {
                      ...img,
                      altText: merged.primaryImageAltText,
                      altTextBn: merged.primaryImageAltTextBn,
                    }
                  : img
              )
            );
          }

          toast.success("Gemini copy applied to product form.", {
            action: {
              label: "Undo",
              onClick: () => {
                setName(snapshot.name);
                setNameBn(snapshot.nameBn);
                setSlug(snapshot.slug);
                setIsSlugManual(snapshot.isSlugManual);
                setSummary(snapshot.summary);
                setSummaryBn(snapshot.summaryBn);
                setDescription(snapshot.description);
                setDescriptionBn(snapshot.descriptionBn);
                setGrade(snapshot.grade);
                setOrigin(snapshot.origin);
                setIngredients(snapshot.ingredients);
                setStorageInstructions(snapshot.storageInstructions);
                setShelfLifeDays(snapshot.shelfLifeDays);
                setSeoTitle(snapshot.seoTitle);
                setSeoDescription(snapshot.seoDescription);
                if (uploadedImages.length > 0) {
                  setUploadedImages((prev) =>
                    prev.map((img, idx) =>
                      idx === primaryIdx
                        ? {
                            ...img,
                            altText: snapshot.primaryAlt,
                            altTextBn: snapshot.primaryAltBn,
                          }
                        : img
                    )
                  );
                }
              },
            },
          });
        }}
      />
    </div>
  );
}
