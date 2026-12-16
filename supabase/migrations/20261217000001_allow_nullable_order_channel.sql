-- =============================================================================
-- Migration: 20261217000001_allow_nullable_order_channel.sql
-- Description:
--   1. Drops NOT NULL and DEFAULT 'web' from public.orders.channel so manual
--      orders created in the admin panel without an explicit channel remain NULL
--      until staff selects an order source.
--   2. Relaxes orders_channel_check to allow NULL alongside valid channels.
--   3. Updates public.admin_sales_breakdown() so NULL channels report as
--      'unassigned' instead of being attributed to 'web'.
-- =============================================================================

BEGIN;

ALTER TABLE public.orders
  ALTER COLUMN channel DROP NOT NULL,
  ALTER COLUMN channel DROP DEFAULT;

ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_channel_check;
ALTER TABLE public.orders
  ADD CONSTRAINT orders_channel_check
  CHECK (
    channel IS NULL
    OR channel IN ('web', 'phone', 'whatsapp', 'facebook', 'walk_in', 'admin')
  );

CREATE OR REPLACE FUNCTION public.admin_sales_breakdown(
  p_from      timestamptz default (now() - interval '30 days'),
  p_to        timestamptz default now(),
  p_dimension text default 'status'
)
RETURNS TABLE (
  dimension_key   text,
  dimension_label text,
  orders_count    bigint,
  revenue         numeric(14,2)
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT coalesce(private.is_staff(), false) THEN
    RAISE EXCEPTION 'FORBIDDEN: staff access required' USING errcode = 'P0001';
  END IF;

  IF p_dimension = 'status' THEN
    RETURN QUERY
    SELECT
      o.status::text AS dimension_key,
      initcap(replace(o.status::text, '_', ' ')) AS dimension_label,
      count(*)::bigint AS orders_count,
      coalesce(sum(o.grand_total), 0)::numeric(14,2) AS revenue
    FROM public.orders o
    WHERE o.created_at >= p_from AND o.created_at <= p_to
    GROUP BY o.status
    ORDER BY orders_count DESC;

  ELSIF p_dimension = 'channel' THEN
    RETURN QUERY
    SELECT
      coalesce(nullif(trim(o.channel), ''), 'unassigned') AS dimension_key,
      initcap(replace(coalesce(nullif(trim(o.channel), ''), 'unassigned'), '_', ' ')) AS dimension_label,
      count(*)::bigint AS orders_count,
      coalesce(sum(o.grand_total), 0)::numeric(14,2) AS revenue
    FROM public.orders o
    WHERE o.created_at >= p_from
      AND o.created_at <= p_to
      AND o.status NOT IN ('cancelled', 'returned', 'incomplete_order')
    GROUP BY 1, 2
    ORDER BY revenue DESC;

  ELSIF p_dimension = 'utm_source' THEN
    RETURN QUERY
    SELECT
      coalesce(nullif(trim(o.attribution ->> 'utm_source'), ''), 'Direct') AS dimension_key,
      coalesce(nullif(trim(o.attribution ->> 'utm_source'), ''), 'Direct / Organic') AS dimension_label,
      count(*)::bigint AS orders_count,
      coalesce(sum(o.grand_total), 0)::numeric(14,2) AS revenue
    FROM public.orders o
    WHERE o.created_at >= p_from
      AND o.created_at <= p_to
      AND o.status NOT IN ('cancelled', 'returned', 'incomplete_order')
    GROUP BY 1
    ORDER BY revenue DESC;

  ELSIF p_dimension = 'district' THEN
    RETURN QUERY
    SELECT
      coalesce(nullif(trim(o.shipping_address ->> 'district'), ''), 'Other') AS dimension_key,
      coalesce(nullif(trim(o.shipping_address ->> 'district'), ''), 'Other Districts') AS dimension_label,
      count(*)::bigint AS orders_count,
      coalesce(sum(o.grand_total), 0)::numeric(14,2) AS revenue
    FROM public.orders o
    WHERE o.created_at >= p_from
      AND o.created_at <= p_to
      AND o.status NOT IN ('cancelled', 'returned', 'incomplete_order')
    GROUP BY 1
    ORDER BY revenue DESC;

  ELSE
    RAISE EXCEPTION 'INVALID_DIMENSION: valid dimensions are status, channel, utm_source, district'
      USING errcode = 'P0001';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_sales_breakdown(timestamptz, timestamptz, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_sales_breakdown(timestamptz, timestamptz, text) TO authenticated;

COMMIT;
