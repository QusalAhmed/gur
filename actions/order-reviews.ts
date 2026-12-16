"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { isValidUuid } from "@/lib/security";

export interface ReviewInviteItemSummary {
  productName: string;
  variantName: string;
  quantity: number;
}

export interface SubmittedOrderReviewSummary {
  reviewerName: string;
  rating: number;
  body: string | null;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
}

export interface OrderReviewInviteData {
  reviewToken: string;
  orderNumber: string;
  status: string;
  eligible: boolean;
  deliveredAt: string | null;
  defaultReviewerName: string;
  items: ReviewInviteItemSummary[];
  alreadySubmitted: boolean;
  existingReview: SubmittedOrderReviewSummary | null;
}

export type GetOrderReviewInviteResult =
  | { success: true; data: OrderReviewInviteData }
  | { success: false; notFound?: boolean; error: string };

export type SubmitOrderReviewResult =
  | {
      success: true;
      review: SubmittedOrderReviewSummary;
    }
  | {
      success: false;
      alreadySubmitted?: boolean;
      error: string;
    };

const submitOrderReviewSchema = z.object({
  reviewToken: z.string().trim().refine((val) => isValidUuid(val), {
    message: "Invalid review link token.",
  }),
  reviewerName: z
    .string()
    .trim()
    .max(80, "Display name must be 80 characters or fewer.")
    .optional(),
  rating: z
    .number()
    .int("Rating must be a whole number.")
    .min(1, "Please select at least 1 star.")
    .max(5, "Rating cannot exceed 5 stars."),
  comment: z
    .string()
    .trim()
    .max(1500, "Review comment must be 1,500 characters or fewer.")
    .optional(),
});

function sanitizeDisplayText(raw: string | undefined | null, maxLen: number): string {
  if (!raw || typeof raw !== "string") return "";
  return raw.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

function resolveDefaultReviewerName(rawName?: string | null): string {
  const clean = sanitizeDisplayText(rawName, 80);
  if (!clean || clean.toLowerCase() === "customer") return "";
  return clean;
}

/**
 * Loads minimal, non-sensitive order context for a customer review invitation token.
 * Strictly requires a valid UUID matching `orders.review_token`.
 */
export async function getOrderReviewInviteAction(
  reviewToken: string
): Promise<GetOrderReviewInviteResult> {
  const cleanToken = typeof reviewToken === "string" ? reviewToken.trim() : "";
  if (!cleanToken || !isValidUuid(cleanToken)) {
    return { success: false, notFound: true, error: "Invalid review link." };
  }

  try {
    const client = getSupabaseAdmin();
    const { data: orderRow, error: orderErr } = await client
      .from("orders")
      .select(
        "id, order_number, status, customer_name, delivered_at, order_items (product_name, variant_name, quantity)"
      )
      .eq("review_token", cleanToken)
      .maybeSingle();

    if (orderErr || !orderRow) {
      return { success: false, notFound: true, error: "Review link not found." };
    }

    const { data: existingRow } = await client
      .from("product_reviews")
      .select("reviewer_name, rating, body, status, created_at")
      .eq("order_id", orderRow.id)
      .maybeSingle();

    const rawItems = Array.isArray((orderRow as any).order_items)
      ? (orderRow as any).order_items
      : [];

    const items: ReviewInviteItemSummary[] = rawItems.map((it: any) => ({
      productName: String(it?.product_name || "Pure Molasses"),
      variantName: String(it?.variant_name || ""),
      quantity: Math.max(1, Number(it?.quantity) || 1),
    }));

    const existingReview: SubmittedOrderReviewSummary | null = existingRow
      ? {
          reviewerName: String(existingRow.reviewer_name || "Customer"),
          rating: Math.min(5, Math.max(1, Number(existingRow.rating) || 5)),
          body: existingRow.body ? String(existingRow.body) : null,
          status: (existingRow.status as SubmittedOrderReviewSummary["status"]) || "pending",
          createdAt: String(existingRow.created_at || ""),
        }
      : null;

    return {
      success: true,
      data: {
        reviewToken: cleanToken,
        orderNumber: String(orderRow.order_number || ""),
        status: String(orderRow.status || ""),
        eligible: orderRow.status === "delivered",
        deliveredAt: orderRow.delivered_at ? String(orderRow.delivered_at) : null,
        defaultReviewerName: resolveDefaultReviewerName(orderRow.customer_name),
        items,
        alreadySubmitted: Boolean(existingReview),
        existingReview,
      },
    };
  } catch (err) {
    console.error("[OrderReviews] Failed to load review invite:", err);
    return {
      success: false,
      error: "Unable to load review page right now. Please try again shortly.",
    };
  }
}

/**
 * Submits a one-time order-level customer review using an unguessable `review_token`.
 * Reviews enter `pending` moderation and do not alter product star averages.
 */
export async function submitOrderReviewAction(input: {
  reviewToken: string;
  reviewerName?: string;
  rating: number;
  comment?: string;
}): Promise<SubmitOrderReviewResult> {
  const parsed = submitOrderReviewSchema.safeParse({
    reviewToken: input?.reviewToken,
    reviewerName: input?.reviewerName,
    rating: Number(input?.rating),
    comment: input?.comment,
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message || "Invalid review submission.",
    };
  }

  try {
    const client = getSupabaseAdmin();
    const { data: orderRow, error: orderErr } = await client
      .from("orders")
      .select("id, order_number, status, customer_name")
      .eq("review_token", parsed.data.reviewToken)
      .maybeSingle();

    if (orderErr || !orderRow) {
      return {
        success: false,
        error: "This review link is invalid or no longer active.",
      };
    }

    if (orderRow.status !== "delivered") {
      return {
        success: false,
        error: "Reviews can only be submitted once the parcel has been delivered.",
      };
    }

    const { data: existingRow } = await client
      .from("product_reviews")
      .select("id")
      .eq("order_id", orderRow.id)
      .maybeSingle();

    if (existingRow) {
      return {
        success: false,
        alreadySubmitted: true,
        error: "A review has already been submitted for this order.",
      };
    }

    const submittedName = sanitizeDisplayText(parsed.data.reviewerName, 80);
    const fallbackOrderName = resolveDefaultReviewerName(orderRow.customer_name);
    const finalReviewerName = submittedName || fallbackOrderName || "সম্মানিত গ্রাহক";

    const cleanComment = sanitizeDisplayText(parsed.data.comment, 1500);
    const finalBody = cleanComment ? cleanComment : null;

    const { data: inserted, error: insertErr } = await client
      .from("product_reviews")
      .insert({
        order_id: orderRow.id,
        product_id: null,
        user_id: null,
        reviewer_name: finalReviewerName,
        rating: parsed.data.rating,
        title: null,
        body: finalBody,
        status: "pending",
        is_verified_purchase: true,
      })
      .select("reviewer_name, rating, body, status, created_at")
      .single();

    if (insertErr) {
      if (insertErr.code === "23505") {
        return {
          success: false,
          alreadySubmitted: true,
          error: "A review has already been submitted for this order.",
        };
      }
      console.error("[OrderReviews] Insert failed:", insertErr);
      return {
        success: false,
        error: "Could not save your review. Please try again.",
      };
    }

    try {
      await client.from("order_events").insert({
        order_id: orderRow.id,
        event_type: "review_submitted",
        to_value: String(parsed.data.rating),
        message: `Customer submitted order review (${parsed.data.rating}/5 stars)`,
        actor_id: null,
      });
    } catch {
      // Non-critical timeline log
    }

    try {
      revalidatePath("/admin/reviews");
    } catch {
      // Ignore outside Next.js request context (e.g. unit tests)
    }

    return {
      success: true,
      review: {
        reviewerName: String(inserted?.reviewer_name || finalReviewerName),
        rating: Number(inserted?.rating || parsed.data.rating),
        body: inserted?.body ? String(inserted.body) : finalBody,
        status: (inserted?.status as SubmittedOrderReviewSummary["status"]) || "pending",
        createdAt: String(inserted?.created_at || new Date().toISOString()),
      },
    };
  } catch (err) {
    console.error("[OrderReviews] Unexpected error submitting review:", err);
    return {
      success: false,
      error: "An unexpected error occurred while submitting your review.",
    };
  }
}
