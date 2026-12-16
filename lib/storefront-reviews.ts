import { getSupabaseAdmin } from "@/lib/supabase/admin";

export interface PublicApprovedReview {
  id: string;
  reviewerName: string;
  rating: number;
  body: string | null;
  isVerifiedPurchase: boolean;
  createdAt: string;
}

export interface PublicApprovedReviewsResult {
  reviews: PublicApprovedReview[];
  totalCount: number;
  averageRating: number;
}

/**
 * Fetches approved customer reviews for public storefront display without
 * exposing private customer fields (phone, address, email, or order UUIDs).
 */
export async function fetchPublicApprovedReviews(options?: {
  limit?: number;
  throwOnError?: boolean;
}): Promise<PublicApprovedReviewsResult> {
  const limit = Math.min(24, Math.max(1, options?.limit ?? 12));
  const client = getSupabaseAdmin();

  const { data, count, error } = await client
    .from("product_reviews")
    .select("id, reviewer_name, rating, body, is_verified_purchase, created_at", {
      count: "exact",
    })
    .eq("status", "approved")
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error || !Array.isArray(data)) {
    if (options?.throwOnError) {
      throw new Error(error?.message || "Failed to fetch approved reviews");
    }
    return { reviews: [], totalCount: 0, averageRating: 0 };
  }

  const reviews: PublicApprovedReview[] = data.map((row: any) => ({
    id: String(row.id),
    reviewerName:
      typeof row.reviewer_name === "string" && row.reviewer_name.trim()
        ? row.reviewer_name.trim()
        : "সম্মানিত গ্রাহক",
    rating: Math.min(5, Math.max(1, Math.round(Number(row.rating) || 5))),
    body: typeof row.body === "string" && row.body.trim() ? row.body.trim() : null,
    isVerifiedPurchase: Boolean(row.is_verified_purchase),
    createdAt: String(row.created_at || ""),
  }));

  const totalCount = typeof count === "number" ? count : reviews.length;
  let averageRating = 0;

  if (totalCount > 0) {
    if (totalCount <= reviews.length) {
      const sum = reviews.reduce((acc, r) => acc + r.rating, 0);
      averageRating = Math.round((sum / reviews.length) * 10) / 10;
    } else {
      const { data: ratingRows } = await client
        .from("product_reviews")
        .select("rating")
        .eq("status", "approved");
      if (Array.isArray(ratingRows) && ratingRows.length > 0) {
        const sum = ratingRows.reduce(
          (acc, r: any) => acc + (Number(r?.rating) || 0),
          0
        );
        averageRating = Math.round((sum / ratingRows.length) * 10) / 10;
      }
    }
  }

  return {
    reviews,
    totalCount,
    averageRating,
  };
}
