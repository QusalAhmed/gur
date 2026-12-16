-- =============================================================================
-- Migration: Order Review Links & Order-Level Guest Reviews
-- Timestamp: 2026-12-16
-- Description:
--   1. Adds unique unguessable `review_token` column to `public.orders`
--      (separate from `public_token`) and marks it immutable in `orders_before_update()`.
--   2. Updates `public.product_reviews` to support order-level guest reviews:
--      - Makes `product_id` and `user_id` nullable.
--      - Adds `order_id` FK referencing `public.orders(id)` with a partial unique
--        index enforcing one review per order.
--      - Adds an index for approved reviews ordered by `created_at DESC`.
--   3. Updates `private.reviews_before_write()` and `private.reviews_refresh_rating()`
--      to preserve guest `reviewer_name`, verify delivered order ownership, and skip
--      product rating recalculation when `product_id IS NULL`.
--   4. Upgrades legacy default `notifications.sms_template_delivered` in `public.site_settings`
--      to the concise 2-segment Bengali template containing `{review_url}`.
-- =============================================================================

BEGIN;

-- 1. Add dedicated review_token to public.orders
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS review_token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid();

CREATE INDEX IF NOT EXISTS idx_orders_review_token
  ON public.orders (review_token);

-- Keep review_token immutable alongside order_number, public_token, and currency
CREATE OR REPLACE FUNCTION private.orders_before_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  v_flow CONSTANT text[] := ARRAY['incomplete_order','pending','confirmed','processing','shipped','delivered'];
BEGIN
  IF new.order_number IS DISTINCT FROM old.order_number
     OR new.public_token IS DISTINCT FROM old.public_token
     OR new.review_token IS DISTINCT FROM old.review_token
     OR new.currency     IS DISTINCT FROM old.currency THEN
    RAISE EXCEPTION 'ORDER_IMMUTABLE: order_number, public_token, review_token and currency cannot change' USING errcode = 'P0001';
  END IF;

  IF new.status IS DISTINCT FROM old.status THEN
    IF old.status IN ('cancelled','returned') THEN
      RAISE EXCEPTION 'ORDER_FINAL: order is already %', old.status USING errcode = 'P0001';
    ELSIF new.status = 'cancelled' THEN
      IF old.status IN ('shipped','delivered') THEN
        RAISE EXCEPTION 'ORDER_NOT_CANCELLABLE: order is already %', old.status USING errcode = 'P0001';
      END IF;
      new.cancelled_at := coalesce(new.cancelled_at, now());
    ELSIF new.status = 'returned' THEN
      IF old.status NOT IN ('shipped','delivered') THEN
        RAISE EXCEPTION 'ORDER_NOT_RETURNABLE: order is still %', old.status USING errcode = 'P0001';
      END IF;
    ELSIF array_position(v_flow, new.status::text) <= array_position(v_flow, old.status::text) THEN
      RAISE EXCEPTION 'ORDER_STATUS_BACKWARDS: % -> %', old.status, new.status USING errcode = 'P0001';
    END IF;

    -- Enforce order items and phone details before moving to confirmed or higher
    IF array_position(v_flow, new.status::text) >= array_position(v_flow, 'confirmed'::text) THEN
      IF NOT EXISTS (SELECT 1 FROM public.order_items WHERE order_id = new.id) THEN
        RAISE EXCEPTION 'ORDER_ITEMS_REQUIRED: at least one order item is required before confirming order' USING errcode = 'P0001';
      END IF;

      IF new.customer_phone IS NULL OR new.customer_phone !~ '^\+[1-9][0-9]{7,14}$' THEN
        RAISE EXCEPTION 'CUSTOMER_PHONE_REQUIRED: valid customer phone is required before confirming order' USING errcode = 'P0001';
      END IF;
    END IF;

    IF new.status = 'confirmed' THEN new.confirmed_at := coalesce(new.confirmed_at, now()); END IF;
    IF new.status = 'shipped'   THEN new.shipped_at   := coalesce(new.shipped_at,   now()); END IF;
    IF new.status = 'delivered' THEN
      new.delivered_at := coalesce(new.delivered_at, now());
      IF new.amount_paid = 0 AND new.advance_paid > 0 THEN
        new.amount_paid := new.advance_paid;
      END IF;
    END IF;
  END IF;

  IF new.status IN ('incomplete_order', 'pending', 'confirmed', 'processing', 'shipped') THEN
    new.amount_paid := 0;
  END IF;

  -- Auto-clear pause once order is shipped, delivered, cancelled, or returned
  IF new.status IN ('shipped', 'delivered', 'cancelled', 'returned') THEN
    new.is_paused := false;
    new.paused_at := null;
  ELSIF new.is_paused = true THEN
    IF old.is_paused IS DISTINCT FROM true THEN
      new.paused_at := coalesce(new.paused_at, now());
    END IF;
  ELSE
    new.paused_at := null;
  END IF;

  RETURN new;
END;
$$;

-- 2. Extend public.product_reviews for guest order-level reviews
ALTER TABLE public.product_reviews
  ALTER COLUMN product_id DROP NOT NULL,
  ALTER COLUMN user_id DROP NOT NULL;

ALTER TABLE public.product_reviews
  ADD COLUMN IF NOT EXISTS order_id uuid REFERENCES public.orders (id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_product_reviews_order_id_unique
  ON public.product_reviews (order_id)
  WHERE order_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_product_reviews_approved_created_at
  ON public.product_reviews (created_at DESC)
  WHERE status = 'approved';

-- 3. Update review triggers to support order-level guest reviews cleanly
CREATE OR REPLACE FUNCTION private.reviews_before_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_untrusted boolean := auth.uid() IS NOT NULL AND NOT private.can_manage_orders();
BEGIN
  IF tg_op = 'INSERT' THEN
    IF new.order_id IS NOT NULL THEN
      new.reviewer_name := left(coalesce(nullif(btrim(coalesce(new.reviewer_name, '')), ''), 'Customer'), 80);
      new.is_verified_purchase := exists (
        SELECT 1
        FROM public.orders o
        WHERE o.id = new.order_id
          AND o.status = 'delivered'
      );
      IF v_untrusted THEN
        new.status := 'pending';
      END IF;
    ELSE
      SELECT coalesce(nullif(split_part(trim(coalesce(p.full_name, '')), ' ', 1), ''), 'Customer')
        INTO new.reviewer_name
        FROM public.profiles p
        WHERE p.id = new.user_id;
      new.reviewer_name := coalesce(new.reviewer_name, 'Customer');
      new.is_verified_purchase := exists (
        SELECT 1
        FROM public.order_items oi
        JOIN public.orders o ON o.id = oi.order_id
        WHERE o.user_id = new.user_id
          AND oi.product_id = new.product_id
          AND o.status = 'delivered'
      );
      IF v_untrusted THEN
        new.status := 'pending';
      END IF;
    END IF;
  ELSIF v_untrusted THEN
    new.product_id := old.product_id;
    new.order_id := old.order_id;
    new.user_id := old.user_id;
    new.reviewer_name := old.reviewer_name;
    new.is_verified_purchase := old.is_verified_purchase;
    new.status := 'pending';
  END IF;
  RETURN new;
END;
$$;

CREATE OR REPLACE FUNCTION private.reviews_refresh_rating()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_product uuid;
BEGIN
  IF tg_op = 'DELETE' THEN
    v_product := old.product_id;
  ELSE
    v_product := new.product_id;
  END IF;

  IF v_product IS NULL THEN
    RETURN NULL;
  END IF;

  UPDATE public.products p
     SET rating_count = s.cnt,
         rating_avg   = s.avg
    FROM (
      SELECT count(*)::integer AS cnt,
             coalesce(round(avg(r.rating)::numeric, 2), 0) AS avg
      FROM public.product_reviews r
      WHERE r.product_id = v_product
        AND r.status = 'approved'
    ) s
   WHERE p.id = v_product;

  RETURN NULL;
END;
$$;

-- 4. Upgrade legacy default delivered SMS template if untouched
UPDATE public.site_settings
   SET value = '"প্রিয় {customer_name}, অর্ডার #{order_number} ডেলিভারি হয়েছে। আপনার মতামত দিন: {review_url} - {store_name}"'::jsonb,
       updated_at = now()
 WHERE key = 'notifications.sms_template_delivered'
   AND value IN (
     '"প্রিয় {customer_name}, আপনার অর্ডার #{order_number} সফলভাবে ডেলিভারি সম্পন্ন হয়েছে। খেজুরের খাঁটি গুড়-এর সাথে থাকার জন্য ধন্যবাদ!"'::jsonb,
     '"প্রিয় {customer_name}, আপনার অর্ডার #{order_number} সফলভাবে ডেলিভারি সম্পন্ন হয়েছে। {store_name}-এর সাথে থাকার জন্য ধন্যবাদ!"'::jsonb
   );

COMMIT;
