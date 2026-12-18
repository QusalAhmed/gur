"use server";

import { assertStaffRole, getActorUuid } from "@/lib/admin-guard";
import {
  bookSteadfastParcelInternal,
  bookSteadfastBulkParcelsInternal,
  getSteadfastBalanceInternal,
  recreateSteadfastParcelInternal,
  getSteadfastDeliveryRecordInternal,
  batchGetSteadfastDeliveryRecordsInternal,
} from "@/lib/steadfast-service";
import {
  checkBdCourierConnectionInternal,
  getBdCourierPlanInternal,
} from "@/lib/bdcourier-service";
import type {
  BdCourierConnectionResult,
  BdCourierPlanResult,
} from "@/lib/bdcourier";
import type { Order } from "@/types/order";
import type {
  BookSteadfastResponse,
  BulkBookSteadfastResult,
  BulkBookingItemResult,
  SteadfastBalanceResult,
  UpdateOrderStatusWithSteadfastParams,
  UpdateOrderStatusWithSteadfastResult,
  SteadfastPayloadSnapshot,
  SteadfastDiffItem,
  SteadfastDiffResult,
  RecreateSteadfastParcelParams,
  RecreateSteadfastParcelResult,
  SteadfastDeliveryRecord,
  GetSteadfastDeliveryRecordResponse,
  SteadfastRiskAssessment,
} from "@/lib/steadfast";

export type {
  BookSteadfastResponse,
  BulkBookSteadfastResult,
  BulkBookingItemResult,
  SteadfastBalanceResult,
  UpdateOrderStatusWithSteadfastParams,
  UpdateOrderStatusWithSteadfastResult,
  SteadfastPayloadSnapshot,
  SteadfastDiffItem,
  SteadfastDiffResult,
  RecreateSteadfastParcelParams,
  RecreateSteadfastParcelResult,
  SteadfastDeliveryRecord,
  GetSteadfastDeliveryRecordResponse,
  SteadfastRiskAssessment,
};

/**
 * Server Action: Book a single parcel with Steadfast Courier.
 */
export async function bookSteadfastParcelAction(
  order: Order,
  customCodAmount?: number,
  overrideInvoice?: string,
  isRecreation: boolean = false
): Promise<BookSteadfastResponse> {
  try {
    await assertStaffRole(["owner", "admin", "manager", "support"]);
    return await bookSteadfastParcelInternal(
      order,
      customCodAmount,
      overrideInvoice,
      isRecreation
    );
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Unauthorized or failed to book parcel.",
    };
  }
}

/**
 * Server Action: Bulk-book parcels with Steadfast Courier (/create_order/bulk-order).
 */
export async function bookSteadfastBulkParcelsAction(
  orders: Order[]
): Promise<BulkBookSteadfastResult> {
  try {
    const session = await assertStaffRole(["owner", "admin", "manager", "support"]);
    return await bookSteadfastBulkParcelsInternal(orders, getActorUuid(session));
  } catch (err: any) {
    return {
      success: false,
      totalRequested: orders?.length || 0,
      successfulCount: 0,
      failedCount: orders?.length || 0,
      results: [],
      error: err?.message || "Unauthorized or bulk booking failed.",
    };
  }
}

/**
 * Server Action: Fetch current Steadfast Courier merchant balance & remittance.
 */
export async function getSteadfastBalanceAction(): Promise<SteadfastBalanceResult> {
  try {
    await assertStaffRole(["owner", "admin", "manager", "support"]);
    return await getSteadfastBalanceInternal();
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Unauthorized or failed to retrieve balance.",
    };
  }
}

/**
 * Server Action: Recreate a Steadfast parcel when critical order info changes after booking.
 */
export async function recreateSteadfastParcelAction(
  params: RecreateSteadfastParcelParams
): Promise<RecreateSteadfastParcelResult> {
  try {
    const session = await assertStaffRole(["owner", "admin", "manager", "support"]);
    return await recreateSteadfastParcelInternal(
      params,
      getActorUuid(session),
      session.user.name
    );
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Unauthorized or failed to recreate parcel.",
    };
  }
}

/**
 * Server Action: Fetch a customer's courier delivery track record by phone number.
 */
export async function getSteadfastDeliveryRecordAction(
  phone: string,
  skipCache: boolean = false
): Promise<GetSteadfastDeliveryRecordResponse> {
  try {
    await assertStaffRole(["owner", "admin", "manager", "support"]);
    return await getSteadfastDeliveryRecordInternal(phone, skipCache);
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Unauthorized or failed to load delivery record.",
    };
  }
}

/**
 * Server Action: Batch lookup cached courier delivery records for an array of phone numbers.
 */
export async function batchGetSteadfastDeliveryRecordsAction(
  phones: string[]
): Promise<Record<string, SteadfastDeliveryRecord>> {
  try {
    await assertStaffRole(["owner", "admin", "manager", "support"]);
    return await batchGetSteadfastDeliveryRecordsInternal(phones);
  } catch {
    return {};
  }
}

/**
 * Server Action: Test BD Courier API connection & authentication.
 */
export async function checkBdCourierConnectionAction(
  overrideApiKey?: string
): Promise<BdCourierConnectionResult> {
  try {
    await assertStaffRole(["owner", "admin"]);
    const trimmed =
      typeof overrideApiKey === "string" &&
      overrideApiKey.trim() &&
      overrideApiKey.trim() !== "********"
        ? overrideApiKey.trim()
        : undefined;
    return await checkBdCourierConnectionInternal(trimmed);
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Unauthorized or failed to check BD Courier connection.",
    };
  }
}

/**
 * Server Action: Fetch BD Courier plan limits and remaining call quota.
 */
export async function getBdCourierPlanAction(
  overrideApiKey?: string
): Promise<BdCourierPlanResult> {
  try {
    await assertStaffRole(["owner", "admin"]);
    const trimmed =
      typeof overrideApiKey === "string" &&
      overrideApiKey.trim() &&
      overrideApiKey.trim() !== "********"
        ? overrideApiKey.trim()
        : undefined;
    return await getBdCourierPlanInternal(trimmed);
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Unauthorized or failed to fetch BD Courier plan.",
    };
  }
}
