"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { assertStaffRole } from "@/lib/admin-guard";
import { mapDatabaseError } from "@/lib/admin-errors";
import { isValidUuid } from "@/lib/security";

export interface ReviewItem {
  id: string;
  productId: string | null;
  orderId?: string | null;
  orderNumber?: string | null;
  product: string;
  customer: string;
  rating: number;
  title: string;
  body: string;
  isVerified: boolean;
  status: "approved" | "pending" | "rejected";
  date: string;
}

export interface AdminReviewsData {
  reviews: ReviewItem[];
  kpis: {
    averageRating: number;
    totalReviews: number;
    pendingCount: number;
    verifiedPercentage: number;
    recommendationRate: number;
  };
}

export async function getAdminReviewsAction(): Promise<{
  success: boolean;
  data: AdminReviewsData;
  error?: string;
}> {
  try {
    await assertStaffRole(["owner", "admin", "manager", "support"]);
    const supabase = getSupabaseAdmin();

    const { data: rawReviews, error } = await supabase
      .from("product_reviews")
      .select(
        `
        id,
        product_id,
        order_id,
        reviewer_name,
        rating,
        title,
        body,
        status,
        is_verified_purchase,
        created_at,
        products:product_id (
          name
        ),
        orders:order_id (
          order_number
        )
      `
      )
      .order("created_at", { ascending: false });

    if (error) throw error;

    const reviews: ReviewItem[] = (rawReviews || []).map((r: any) => {
      const prod = Array.isArray(r.products) ? r.products[0] : r.products;
      const ord = Array.isArray(r.orders) ? r.orders[0] : r.orders;
      const orderNumber = ord?.order_number ? String(ord.order_number) : null;
      const productName = prod?.name
        ? String(prod.name)
        : orderNumber
        ? `Order #${orderNumber}`
        : "Order Review";

      return {
        id: r.id,
        productId: r.product_id || null,
        orderId: r.order_id || null,
        orderNumber,
        product: productName,
        customer: r.reviewer_name || "Verified Customer",
        rating: Number(r.rating || 5),
        title: r.title || (orderNumber ? "Verified Order Review" : "Customer Review"),
        body: r.body || "",
        isVerified: Boolean(r.is_verified_purchase),
        status: (r.status as any) || "pending",
        date: r.created_at,
      };
    });

    // Calculate metrics
    const totalReviews = reviews.length;
    const pendingCount = reviews.filter((r) => r.status === "pending").length;
    const verifiedCount = reviews.filter((r) => r.isVerified).length;
    const highRatings = reviews.filter((r) => r.rating >= 4).length;

    const avgRating =
      totalReviews > 0
        ? Number((reviews.reduce((sum, r) => sum + r.rating, 0) / totalReviews).toFixed(2))
        : 5.0;

    const verifiedPercentage = totalReviews > 0 ? Math.round((verifiedCount / totalReviews) * 100) : 0;
    const recommendationRate = totalReviews > 0 ? Math.round((highRatings / totalReviews) * 100) : 100;

    return {
      success: true,
      data: {
        reviews,
        kpis: {
          averageRating: avgRating,
          totalReviews,
          pendingCount,
          verifiedPercentage,
          recommendationRate,
        },
      },
    };
  } catch (error: any) {
    const friendly = mapDatabaseError(error);
    return {
      success: false,
      error: friendly.message,
      data: {
        reviews: [],
        kpis: {
          averageRating: 5.0,
          totalReviews: 0,
          pendingCount: 0,
          verifiedPercentage: 0,
          recommendationRate: 100,
        },
      },
    };
  }
}

export async function updateReviewStatusAction(payload: {
  id: string;
  status: "approved" | "pending" | "rejected";
}): Promise<{ success: boolean; error?: string }> {
  try {
    await assertStaffRole(["owner", "admin", "manager", "support"]);
    if (!isValidUuid(payload.id)) {
      return { success: false, error: "Invalid review ID" };
    }
    const supabase = getSupabaseAdmin();

    const { error } = await supabase
      .from("product_reviews")
      .update({
        status: payload.status,
        updated_at: new Date().toISOString(),
      })
      .eq("id", payload.id);

    if (error) {
      const friendly = mapDatabaseError(error);
      return { success: false, error: friendly.message };
    }

    revalidateTag("approved-reviews", "max");
    revalidatePath("/");
    revalidatePath("/admin/reviews");
    return { success: true };
  } catch (err: any) {
    const friendly = mapDatabaseError(err);
    return { success: false, error: friendly.message };
  }
}

export async function deleteReviewAction(id: string): Promise<{ success: boolean; error?: string }> {
  try {
    await assertStaffRole(["owner", "admin"]);
    if (!isValidUuid(id)) {
      return { success: false, error: "Invalid review ID" };
    }
    const supabase = getSupabaseAdmin();

    const { error } = await supabase.from("product_reviews").delete().eq("id", id);
    if (error) {
      const friendly = mapDatabaseError(error);
      return { success: false, error: friendly.message };
    }

    revalidateTag("approved-reviews", "max");
    revalidatePath("/");
    revalidatePath("/admin/reviews");
    return { success: true };
  } catch (err: any) {
    const friendly = mapDatabaseError(err);
    return { success: false, error: friendly.message };
  }
}
