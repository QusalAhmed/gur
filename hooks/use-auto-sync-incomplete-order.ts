"use client";

import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import { useSyncIncompleteOrderMutation } from "./use-order";
import { StorefrontOrderItem } from "@/actions/storefront-order";
import { parseBdPhone } from "@/lib/phone";
import {
  DRAFT_CLEARED_EVENT,
  DRAFT_SUBMITTING_EVENT,
  DRAFT_UPDATED_EVENT,
  type DraftClearReason,
  getOrCreateDraftSession,
  notifyDraftSubmitting,
  rotateDraftSession,
  saveDraftOrderId,
} from "@/lib/storefront-draft";

export interface UseAutoSyncIncompleteOrderProps {
  customerPhone: string;
  customerName?: string;
  addressLine?: string;
  customerNote?: string;
  deliveryZone: "inside_dhaka" | "outside_dhaka";
  items: StorefrontOrderItem[];
  enabled?: boolean;
  isSubmitting?: boolean;
  /** Debounce delay in milliseconds after user stops typing (default: 1500ms / 1.5 seconds) */
  debounceMs?: number;
}

/**
 * Computes a deterministic canonical string hash representing current form state.
 * Used to ensure background sync requests ONLY execute when form data has actually changed.
 */
function computeFormHash(data: {
  phone: string;
  name: string;
  address: string;
  note: string;
  zone: string;
  items: StorefrontOrderItem[];
}): string {
  return JSON.stringify({
    p: data.phone,
    n: data.name.trim(),
    a: data.address.trim(),
    no: data.note.trim(),
    z: data.zone,
    i: data.items.map((item) => ({
      pid: item.productId,
      vid: item.variantId,
      q: item.quantity,
      pr: item.unitPrice,
    })),
  });
}

export function useAutoSyncIncompleteOrder({
  customerPhone,
  customerName = "",
  addressLine = "",
  customerNote = "",
  deliveryZone,
  items,
  enabled = true,
  isSubmitting = false,
  debounceMs = 1500,
}: UseAutoSyncIncompleteOrderProps) {
  const [draftOrderId, setDraftOrderId] = useState<string | null>(null);
  const draftOrderIdRef = useRef<string | null>(null);
  const draftTokenRef = useRef<string | null>(null);
  const inFlightPromiseRef = useRef<Promise<any> | null>(null);
  const localSubmittingRef = useRef<boolean>(false);

  // Initialize shared draftOrderId and draftToken from sessionStorage on client mount
  useEffect(() => {
    const session = getOrCreateDraftSession();
    if (session.draftToken) {
      draftTokenRef.current = session.draftToken;
    }
    if (session.orderId) {
      draftOrderIdRef.current = session.orderId;
      queueMicrotask(() => {
        setDraftOrderId(session.orderId);
      });
    }
  }, []);

  const syncMutation = useSyncIncompleteOrderMutation();
  const syncMutationRef = useRef(syncMutation);

  const lastSyncedHashRef = useRef<string>("");
  const currentHashRef = useRef<string>("");
  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);
  const resyncRequestedRef = useRef(false);

  // Parse & validate Bangladeshi phone in all 4 supported formats (+8801..., 8801..., 01..., 1...)
  const parsedPhone = parseBdPhone(customerPhone);
  const isPhoneValid = parsedPhone.isValid;
  const normalizedPhone = parsedPhone.normalized;

  // Keep latest parameters in a ref so background sync closures always access fresh values
  // without triggering spurious re-renders or resetting debounce timers
  const latestPropsRef = useRef({
    customerPhone,
    customerName,
    addressLine,
    customerNote,
    deliveryZone,
    items,
    enabled,
    isSubmitting,
    isPhoneValid,
    normalizedPhone,
  });

  useEffect(() => {
    syncMutationRef.current = syncMutation;
    latestPropsRef.current = {
      customerPhone,
      customerName,
      addressLine,
      customerNote,
      deliveryZone,
      items,
      enabled,
      isSubmitting,
      isPhoneValid,
      normalizedPhone,
    };
  });

  // Compute canonical hash of current form state
  const currentHash = useMemo(() => {
    if (!isPhoneValid) return "";
    return computeFormHash({
      phone: normalizedPhone,
      name: customerName,
      address: addressLine,
      note: customerNote,
      zone: deliveryZone,
      items,
    });
  }, [isPhoneValid, normalizedPhone, customerName, addressLine, customerNote, deliveryZone, items]);

  useEffect(() => {
    currentHashRef.current = currentHash;
  }, [currentHash]);

  // Cancel any scheduled debounced sync
  const cancelPendingSync = useCallback(() => {
    resyncRequestedRef.current = false;
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  // Synchronously block new draft syncs when checkout order submission begins
  const beginOrderSubmit = useCallback(() => {
    localSubmittingRef.current = true;
    cancelPendingSync();
    notifyDraftSubmitting("checkout_submit", draftTokenRef.current);
  }, [cancelPendingSync]);

  // Re-enable draft syncs if order submission fails and user stays on checkout
  const endOrderSubmit = useCallback(() => {
    localSubmittingRef.current = false;
  }, []);

  // Wait for any in-flight sync mutation to settle before completing order
  const awaitInFlightSync = useCallback(async () => {
    cancelPendingSync();
    if (inFlightPromiseRef.current) {
      try {
        await inFlightPromiseRef.current;
      } catch {
        // Safe ignore
      }
    }
  }, [cancelPendingSync]);

  // Clear draft and rotate draftToken upon completed order placement
  const clearDraft = useCallback(
    (reason: DraftClearReason = "checkout_submit") => {
      cancelPendingSync();
      localSubmittingRef.current = false;
      draftOrderIdRef.current = null;
      setDraftOrderId(null);
      lastSyncedHashRef.current = "";
      const nextToken = rotateDraftSession(reason);
      draftTokenRef.current = nextToken;
    },
    [cancelPendingSync]
  );

  // Listen for cross-component draft updates/submissions/resets (e.g. PhoneHelpForm)
  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleDraftSubmitting = () => {
      cancelPendingSync();
    };

    const handleDraftUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ orderId?: string; draftToken?: string }>).detail;
      if (detail?.orderId && (!detail.draftToken || detail.draftToken === draftTokenRef.current)) {
        draftOrderIdRef.current = detail.orderId;
        setDraftOrderId(detail.orderId);
      }
    };

    const handleDraftCleared = (event: Event) => {
      const detail = (event as CustomEvent<{ reason?: DraftClearReason; nextDraftToken?: string }>).detail;
      cancelPendingSync();
      localSubmittingRef.current = false;
      draftOrderIdRef.current = null;
      setDraftOrderId(null);

      if (detail?.nextDraftToken) {
        draftTokenRef.current = detail.nextDraftToken;
      } else {
        const session = getOrCreateDraftSession();
        draftTokenRef.current = session.draftToken;
      }

      // If PhoneHelpForm submitted the draft, prevent CheckoutSection from immediately
      // spawning a brand-new incomplete draft for unchanged form values.
      if (detail?.reason === "phone_help_submit") {
        lastSyncedHashRef.current = currentHashRef.current;
      } else {
        lastSyncedHashRef.current = "";
      }
    };

    window.addEventListener(DRAFT_SUBMITTING_EVENT, handleDraftSubmitting);
    window.addEventListener(DRAFT_UPDATED_EVENT, handleDraftUpdated);
    window.addEventListener(DRAFT_CLEARED_EVENT, handleDraftCleared);
    return () => {
      window.removeEventListener(DRAFT_SUBMITTING_EVENT, handleDraftSubmitting);
      window.removeEventListener(DRAFT_UPDATED_EVENT, handleDraftUpdated);
      window.removeEventListener(DRAFT_CLEARED_EVENT, handleDraftCleared);
    };
  }, [cancelPendingSync]);

  // Primary synchronization function: sends data ONLY if data has changed compared to last sync
  const performSync = useCallback(async () => {
    const {
      enabled: isEnabled,
      isSubmitting: isSub,
      isPhoneValid: isValid,
      normalizedPhone: phone,
      customerName: name,
      addressLine: address,
      customerNote: note,
      deliveryZone: zone,
      items: orderItems,
    } = latestPropsRef.current;

    // Guard: Only sync when enabled, not actively submitting order, and phone is valid
    if (!isEnabled || isSub || localSubmittingRef.current || !isValid || !phone) return;

    // Compute hash for current data snapshot
    const hashToSync = computeFormHash({
      phone,
      name,
      address,
      note,
      zone,
      items: orderItems,
    });

    // Guard: strictly send user data only when form data has changed
    if (hashToSync === lastSyncedHashRef.current) {
      return;
    }

    // Guard: avoid concurrent duplicate in-flight requests; mark that a newer sync is needed
    if (inFlightPromiseRef.current) {
      resyncRequestedRef.current = true;
      return;
    }

    let syncDraftToken = draftTokenRef.current;
    if (!syncDraftToken) {
      syncDraftToken = getOrCreateDraftSession().draftToken;
      draftTokenRef.current = syncDraftToken;
    }

    const mutation = syncMutationRef.current;
    const currentPromise = mutation.mutateAsync({
      orderId: draftOrderIdRef.current || undefined,
      draftToken: syncDraftToken || undefined,
      customerPhone: phone,
      customerName: name.trim() || undefined,
      addressLine: address.trim() || undefined,
      customerNote: note.trim() || undefined,
      deliveryZone: zone,
      items: orderItems,
    });

    inFlightPromiseRef.current = currentPromise;

    try {
      const res = await currentPromise;
      // Ignore stale responses if draftToken was rotated (order already submitted)
      if (syncDraftToken && syncDraftToken !== draftTokenRef.current) {
        return;
      }

      if (res.success) {
        if (res.status && res.status !== "incomplete_order") {
          // Order already moved to pending on server; stop syncing this draft
          resyncRequestedRef.current = false;
          return;
        }

        // Mark this hash as synced immediately on success
        lastSyncedHashRef.current = hashToSync;

        if (res.orderId && res.orderId !== draftOrderIdRef.current) {
          draftOrderIdRef.current = res.orderId;
          setDraftOrderId(res.orderId);
          saveDraftOrderId(res.orderId, syncDraftToken);
        }
      }
    } catch (err) {
      // Silent error: do not block or interrupt the customer's checkout flow
      console.warn("Background incomplete order sync failed silently:", err);
    } finally {
      if (inFlightPromiseRef.current === currentPromise) {
        inFlightPromiseRef.current = null;
      }
      if (
        resyncRequestedRef.current &&
        !localSubmittingRef.current &&
        !latestPropsRef.current.isSubmitting &&
        (!syncDraftToken || syncDraftToken === draftTokenRef.current)
      ) {
        resyncRequestedRef.current = false;
        performSync();
      } else {
        resyncRequestedRef.current = false;
      }
    }
  }, []);

  // Immediate sync trigger (used on field blur, cart quantity changes, or delivery zone toggles)
  const triggerSyncNow = useCallback(() => {
    cancelPendingSync();
    const { isSubmitting: isSub, isPhoneValid: isValid } = latestPropsRef.current;
    if (!isSub && !localSubmittingRef.current && isValid) {
      performSync();
    }
  }, [cancelPendingSync, performSync]);

  // Auto-save: immediately captures draft on valid phone, then debounces 1.5s on subsequent typing
  useEffect(() => {
    if (!enabled || isSubmitting || localSubmittingRef.current || !isPhoneValid || !currentHash) {
      cancelPendingSync();
      return;
    }

    // Do nothing if current form state matches what has already been synced to backend
    if (currentHash === lastSyncedHashRef.current) {
      cancelPendingSync();
      return;
    }

    // Cancel any prior pending timer
    cancelPendingSync();

    // First draft capture: If phone just became valid and no draft exists yet in session/ref,
    // trigger IMMEDIATELY so the lead is captured right away even on rapid visitor bounce!
    if (!draftOrderIdRef.current) {
      performSync();
      return;
    }

    // Subsequent updates: debounce by debounceMs (1.5 seconds)
    debounceTimerRef.current = setTimeout(() => {
      performSync();
    }, debounceMs);

    return () => {
      cancelPendingSync();
    };
  }, [enabled, isSubmitting, isPhoneValid, currentHash, debounceMs, cancelPendingSync, performSync]);

  // Track discrete cart changes and delivery zone toggles immediately (if data has changed)
  const itemsSerialized = useMemo(
    () =>
      JSON.stringify(
        items.map((i) => ({
          pid: i.productId,
          vid: i.variantId,
          qty: i.quantity,
          price: i.unitPrice,
        }))
      ),
    [items]
  );
  const prevItemsSerializedRef = useRef(itemsSerialized);
  const prevZoneRef = useRef(deliveryZone);

  useEffect(() => {
    if (!enabled || isSubmitting || localSubmittingRef.current || !isPhoneValid) return;

    const hasZoneChanged = prevZoneRef.current !== deliveryZone;
    const hasItemsChanged = prevItemsSerializedRef.current !== itemsSerialized;

    if (hasZoneChanged || hasItemsChanged) {
      prevZoneRef.current = deliveryZone;
      prevItemsSerializedRef.current = itemsSerialized;
      triggerSyncNow();
    }
  }, [enabled, isSubmitting, isPhoneValid, deliveryZone, itemsSerialized, triggerSyncNow]);

  return {
    draftOrderId,
    isSyncing: syncMutation.isPending,
    triggerSyncNow,
    cancelPendingSync,
    beginOrderSubmit,
    endOrderSubmit,
    awaitInFlightSync,
    clearDraft,
  };
}
