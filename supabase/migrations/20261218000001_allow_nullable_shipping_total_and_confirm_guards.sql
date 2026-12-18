-- =============================================================================
-- Migration: 20261218000001_allow_nullable_shipping_total_and_confirm_guards.sql
-- Description:
--   1. Drops NOT NULL and DEFAULT 0 from public.orders.shipping_total so
--      manual/draft orders without an explicit delivery charge store NULL
--      instead of 0 (distinguishing unset from explicit 0 free/depot delivery).
--   2. Updates orders_shipping_total_check and orders_totals_consistent to
--      handle NULL shipping_total via coalesce(shipping_total, 0).
--   3. Updates private.orders_before_update() to enforce shipping_total and
--      channel when advancing an order to confirmed or higher.
-- =============================================================================

BEGIN;

-- 1. Allow NULL shipping_total on public.orders and remove DEFAULT 0
ALTER TABLE public.orders
  ALTER COLUMN shipping_total DROP NOT NULL,
  ALTER COLUMN shipping_total DROP DEFAULT;

ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_shipping_total_check;
ALTER TABLE public.orders
  ADD CONSTRAINT orders_shipping_total_check
  CHECK (shipping_total IS NULL OR shipping_total >= 0);

ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_totals_consistent;
ALTER TABLE public.orders
  ADD CONSTRAINT orders_totals_consistent
  CHECK (grand_total = (subtotal - discount_total + coalesce(shipping_total, 0) + tax_total));

-- 2. Enforce shipping_total and channel when advancing status to confirmed+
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

    -- Enforce items, phone, delivery charge, and order channel before moving to confirmed or higher
    IF array_position(v_flow, new.status::text) >= array_position(v_flow, 'confirmed'::text) THEN
      IF NOT EXISTS (SELECT 1 FROM public.order_items WHERE order_id = new.id) THEN
        RAISE EXCEPTION 'ORDER_ITEMS_REQUIRED: at least one order item is required before confirming order' USING errcode = 'P0001';
      END IF;

      IF new.customer_phone IS NULL OR new.customer_phone !~ '^\+[1-9][0-9]{7,14}$' THEN
        RAISE EXCEPTION 'CUSTOMER_PHONE_REQUIRED: valid customer phone is required before confirming order' USING errcode = 'P0001';
      END IF;

      IF new.shipping_total IS NULL THEN
        RAISE EXCEPTION 'SHIPPING_TOTAL_REQUIRED: delivery charge is required before confirming order' USING errcode = 'P0001';
      END IF;

      IF new.channel IS NULL OR char_length(trim(new.channel)) = 0 THEN
        RAISE EXCEPTION 'ORDER_CHANNEL_REQUIRED: order channel is required before confirming order' USING errcode = 'P0001';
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

COMMIT;
