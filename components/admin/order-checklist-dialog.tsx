"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import {
  ResponsiveDialog as Dialog,
  ResponsiveDialogContent as DialogContent,
  ResponsiveDialogDescription as DialogDescription,
  ResponsiveDialogFooter as DialogFooter,
  ResponsiveDialogHeader as DialogHeader,
  ResponsiveDialogTitle as DialogTitle,
} from "@/components/ui/responsive-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  ClipboardCheck,
  Printer,
  Search,
  Scale,
  Package,
  ShoppingBag,
  X,
} from "lucide-react";
import type { Order } from "@/types/order";
import { useSiteSettings } from "@/hooks/use-site-settings";
import {
  consolidateOrderChecklist,
  formatWeightKg,
  type ConsolidatedChecklistProduct,
  type ConsolidatedChecklistVariation,
} from "@/lib/order-checklist";

export type { ConsolidatedChecklistProduct, ConsolidatedChecklistVariation };

export interface OrderChecklistDialogProps {
  isOpen: boolean;
  onClose: () => void;
  orders: Order[];
}

export function OrderChecklistDialog({
  isOpen,
  onClose,
  orders,
}: OrderChecklistDialogProps) {
  const [mounted, setMounted] = React.useState(false);
  const { storeName, logoUrl } = useSiteSettings();
  const [searchQuery, setSearchQuery] = React.useState("");
  const [printDate, setPrintDate] = React.useState("");

  React.useEffect(() => {
    setMounted(true);
  }, []);

  // Sync print attribute onto <html> while checklist dialog is open
  React.useEffect(() => {
    if (!mounted || !isOpen) {
      delete document.documentElement.dataset.printPage;
      return;
    }

    document.documentElement.dataset.printPage = "checklist";
    return () => {
      delete document.documentElement.dataset.printPage;
    };
  }, [mounted, isOpen]);

  // Reset search and refresh timestamp whenever dialog opens or selected orders change
  React.useEffect(() => {
    if (isOpen) {
      setSearchQuery("");
      setPrintDate(
        new Date().toLocaleString("en-GB", {
          dateStyle: "medium",
          timeStyle: "short",
        })
      );
    }
  }, [isOpen, orders]);

  const consolidatedProducts = React.useMemo(
    () => consolidateOrderChecklist(orders),
    [orders]
  );

  const totalWeightKg = React.useMemo(
    () => consolidatedProducts.reduce((acc, product) => acc + product.total_weight_kg, 0),
    [consolidatedProducts]
  );

  const filteredProducts = React.useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return consolidatedProducts;

    return consolidatedProducts.filter((product) => {
      if (
        product.display_name.toLowerCase().includes(query) ||
        product.product_name.toLowerCase().includes(query) ||
        product.product_name_bn.toLowerCase().includes(query)
      ) {
        return true;
      }

      return product.variations.some(
        (v) =>
          v.display_name.toLowerCase().includes(query) ||
          v.variant_name.toLowerCase().includes(query) ||
          v.variant_name_bn.toLowerCase().includes(query) ||
          v.sku.toLowerCase().includes(query)
      );
    });
  }, [consolidatedProducts, searchQuery]);

  const handlePrint = () => {
    window.print();
  };

  const displayName = storeName || "Gramayon";
  const displayLogo = logoUrl || "/admin-icon/icon-192.png";
  const nowFormatted =
    printDate ||
    new Date().toLocaleString("en-GB", {
      dateStyle: "medium",
      timeStyle: "short",
    });

  if (!mounted || !isOpen) return null;

  return (
    <>
      {/* Page size rule for 58mm rolling paper (layout styles live in globals.css) */}
      <style
        dangerouslySetInnerHTML={{
          __html: "@media print { @page { size: auto; margin: 0; } }",
        }}
      />

      {/* Dedicated Hidden Container for 58mm Thermal Roll Printing */}
      {createPortal(
        <div id="order-checklist-thermal-print" className="hidden" aria-hidden="true">
          <div style={{ textAlign: "center", marginBottom: "4px" }}>
            {displayLogo && (
              <img
                src={displayLogo}
                alt={displayName}
                style={{
                  width: "26px",
                  height: "26px",
                  objectFit: "contain",
                  margin: "0 auto 2px",
                  display: "block",
                }}
              />
            )}
            <div style={{ fontSize: "14px", fontWeight: "bold", lineHeight: 1.2 }}>
              {displayName}
            </div>
            <div
              style={{
                fontSize: "12px",
                fontWeight: 800,
                marginTop: "2px",
                letterSpacing: "0.5px",
              }}
            >
              === PACKING CHECK LIST ===
            </div>
            <div style={{ fontSize: "9px", color: "#333", marginTop: "2px" }}>
              {nowFormatted}
            </div>
            <div style={{ fontSize: "9px", marginTop: "2px" }}>
              Orders: {orders.length}
            </div>
          </div>

          <div style={{ borderBottom: "1px dashed #000", margin: "4px 0" }} />

          <div style={{ fontSize: "10px" }}>
            {consolidatedProducts.map((product) => (
              <div
                key={product.key}
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  padding: "3px 0",
                  borderBottom: "1px dotted #ccc",
                }}
              >
                <div
                  style={{
                    display: "inline-block",
                    width: "11px",
                    height: "11px",
                    border: "1.2px solid #000",
                    marginRight: "5px",
                    marginTop: "1.5px",
                    flexShrink: 0,
                  }}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "baseline",
                      gap: "4px",
                      fontWeight: "bold",
                      fontSize: "11px",
                      lineHeight: 1.25,
                    }}
                  >
                    <span>{product.display_name}</span>
                    {product.total_weight_kg > 0 && (
                      <span style={{ whiteSpace: "nowrap", flexShrink: 0 }}>
                        {formatWeightKg(product.total_weight_kg)}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: "9px", color: "#222", marginTop: "1px" }}>
                    {product.variations
                      .map((v) => `${v.display_name || "Standard"} × ${v.quantity}`)
                      .join("  •  ")}
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div style={{ borderBottom: "1px dashed #000", margin: "4px 0" }} />

          <div style={{ fontSize: "10px", lineHeight: 1.4 }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span>Total Products:</span>
              <strong>{consolidatedProducts.length}</strong>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: "11px" }}>
              <span>Total Weight:</span>
              <strong style={{ fontSize: "12px" }}>{formatWeightKg(totalWeightKg)}</strong>
            </div>
          </div>

          <div style={{ borderBottom: "1px dashed #000", margin: "6px 0 4px 0" }} />

          <div style={{ fontSize: "9px", marginTop: "8px", paddingTop: "4px" }}>
            <div>Packer: ________________________</div>
            <div style={{ marginTop: "4px" }}>Verified: ______________________</div>
          </div>
        </div>,
        document.body
      )}

      {/* Screen Interactive Dialog */}
      <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="sm:max-w-[680px] max-h-[90vh] flex flex-col p-0 gap-0 overflow-hidden bg-card">
          {/* Flat Header & Summary Metrics */}
          <DialogHeader className="px-5 pt-5 pb-4 border-b border-border bg-muted/25 space-y-4">
            <div className="flex items-start justify-between gap-3 pr-6">
              <div className="flex items-center gap-3">
                <div className="h-9 w-9 rounded-lg bg-emerald-600/10 text-emerald-700 dark:text-emerald-400 border border-emerald-600/20 flex items-center justify-center shrink-0">
                  <ClipboardCheck className="h-4.5 w-4.5" />
                </div>
                <div className="text-left">
                  <DialogTitle className="text-base font-semibold tracking-tight text-foreground flex items-center gap-2 flex-wrap">
                    <span>Packing Check List</span>
                    <Badge
                      variant="secondary"
                      className="text-[11px] font-medium px-2 py-0 h-5 bg-background border border-border text-foreground"
                    >
                      {orders.length} order{orders.length !== 1 ? "s" : ""}
                    </Badge>
                  </DialogTitle>
                  <DialogDescription className="text-xs text-muted-foreground mt-0.5">
                    Total weight per product with variation quantities for dispatch packing.
                  </DialogDescription>
                </div>
              </div>
            </div>

            {/* 3-Metric Summary Strip */}
            <div className="grid grid-cols-3 gap-2.5">
              <div className="flex items-center gap-2.5 px-3 py-2 rounded-lg bg-background border border-border">
                <ShoppingBag className="h-4 w-4 text-slate-500 dark:text-slate-400 shrink-0" />
                <div className="min-w-0 text-left">
                  <span className="text-[11px] font-medium text-muted-foreground block leading-tight">
                    Orders
                  </span>
                  <span className="text-sm font-semibold font-mono text-foreground">
                    {orders.length}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2.5 px-3 py-2 rounded-lg bg-background border border-border">
                <Package className="h-4 w-4 text-slate-500 dark:text-slate-400 shrink-0" />
                <div className="min-w-0 text-left">
                  <span className="text-[11px] font-medium text-muted-foreground block leading-tight">
                    Products
                  </span>
                  <span className="text-sm font-semibold font-mono text-foreground">
                    {consolidatedProducts.length}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2.5 px-3 py-2 rounded-lg bg-emerald-500/8 dark:bg-emerald-500/10 border border-emerald-600/25">
                <Scale className="h-4 w-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                <div className="min-w-0 text-left">
                  <span className="text-[11px] font-medium text-emerald-800/80 dark:text-emerald-300/80 block leading-tight">
                    Total Weight
                  </span>
                  <span className="text-sm font-bold font-mono text-emerald-700 dark:text-emerald-300">
                    {formatWeightKg(totalWeightKg)}
                  </span>
                </div>
              </div>
            </div>
          </DialogHeader>

          {/* Search Toolbar */}
          <div className="px-5 py-2.5 border-b border-border bg-background">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
              <Input
                type="text"
                placeholder="Search product or variation..."
                aria-label="Search products or variations"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-8.5 pl-8.5 pr-8 text-xs bg-muted/20 border-border focus-visible:ring-2"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground rounded-sm p-0.5 transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Compact Product Cards List */}
          <div className="flex-1 overflow-y-auto px-5 py-3.5 max-h-[420px] bg-muted/10">
            {filteredProducts.length === 0 ? (
              <div className="text-center py-12 px-4 text-muted-foreground text-xs border border-dashed border-border rounded-lg bg-background">
                {consolidatedProducts.length === 0
                  ? "No products found in the selected orders."
                  : "No products match your search filter."}
              </div>
            ) : (
              <ul className="space-y-2" aria-label="Consolidated packing products">
                {filteredProducts.map((product) => (
                  <li
                    key={product.key}
                    className="rounded-lg border border-border bg-card px-3.5 py-2.5 transition-colors duration-150 hover:border-slate-300 dark:hover:border-slate-700"
                  >
                    {/* Card Header: Product Name + Product Total Weight */}
                    <div className="flex items-start justify-between gap-3">
                      <h3 className="font-bangla text-sm font-semibold text-foreground leading-snug min-w-0 break-words">
                        {product.display_name}
                      </h3>
                      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-600/10 text-emerald-700 dark:text-emerald-300 border border-emerald-600/20 px-2 py-0.5 text-xs font-bold font-mono shrink-0 whitespace-nowrap">
                        {formatWeightKg(product.total_weight_kg)}
                      </span>
                    </div>

                    {/* Variation Quantity Pills */}
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {product.variations.map((variation) => (
                        <span
                          key={variation.key}
                          className="inline-flex items-center gap-1.5 rounded-md bg-muted/60 border border-border px-2 py-0.5 text-xs text-foreground"
                        >
                          <span className="font-bangla text-muted-foreground">
                            {variation.display_name || "Standard"}
                          </span>
                          <span className="font-mono font-bold text-foreground">
                            × {variation.quantity}
                          </span>
                        </span>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Footer */}
          <DialogFooter className="px-5 py-3 border-t border-border bg-muted/20 flex flex-row items-center justify-between gap-2">
            <div className="text-xs text-muted-foreground">
              Showing <span className="font-medium text-foreground">{filteredProducts.length}</span>{" "}
              of <span className="font-medium text-foreground">{consolidatedProducts.length}</span>{" "}
              product{consolidatedProducts.length !== 1 ? "s" : ""}
              <span className="mx-1.5 text-border">•</span>
              Total Weight:{" "}
              <strong className="font-mono text-foreground">{formatWeightKg(totalWeightKg)}</strong>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="default"
                size="sm"
                onClick={handlePrint}
                disabled={consolidatedProducts.length === 0}
                className="h-8 text-xs bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer transition-colors duration-150 focus-visible:ring-2"
              >
                <Printer className="h-3.5 w-3.5 mr-1.5" />
                Print 58mm
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onClose}
                className="h-8 text-xs cursor-pointer transition-colors duration-150 focus-visible:ring-2"
              >
                Close
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
