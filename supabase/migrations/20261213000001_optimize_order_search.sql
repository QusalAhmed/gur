-- =============================================================================
-- Migration: Optimize Admin Order Search (Indexes + Consolidated RPC)
-- Timestamp: 2026-12-13
-- Description:
--   1. Creates an IMMUTABLE search-text expression helper and a single GIN
--      pg_trgm index on public.orders covering order_number, customer_name,
--      phones, customer_note, shipping_method_name, courier tracking fields,
--      and shipping_address fields.
--   2. Adds B-tree indexes on orders(placed_at DESC), (channel, placed_at DESC),
--      (payment_status, placed_at DESC), partial-delivery order_events, plus
--      pg_trgm indexes on products(slug) and profiles(full_name, phone) for
--      global quick search.
--   3. Adds public.admin_search_orders(...) RPC that computes status_counts,
--      total_revenue, total_count, paginated orders (with items, products,
--      variants, combo_components, events, notes), and sibling orders in a
--      single database round-trip.
-- =============================================================================

BEGIN;

-- Ensure pg_trgm exists in extensions schema
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

-- -----------------------------------------------------------------------------
-- 1. IMMUTABLE SEARCH EXPRESSION + GIN TRIGRAM INDEX ON public.orders
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.order_search_text(o public.orders)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT
    coalesce(o.order_number, '') || chr(10) ||
    coalesce(o.customer_name, '') || chr(10) ||
    coalesce(o.customer_phone, '') || chr(10) ||
    coalesce(o.customer_alternative_phone, '') || chr(10) ||
    coalesce(o.shipping_phone, '') || chr(10) ||
    coalesce(o.customer_note, '') || chr(10) ||
    coalesce(o.shipping_method_name, '') || chr(10) ||
    coalesce(o.courier_consignment_id, '') || chr(10) ||
    coalesce(o.courier_tracking_code, '') || chr(10) ||
    coalesce(o.courier_invoice, '') || chr(10) ||
    coalesce(o.shipping_address ->> 'address_line', '') || chr(10) ||
    coalesce(o.shipping_address ->> 'district', '') || chr(10) ||
    coalesce(o.shipping_address ->> 'division', '') || chr(10) ||
    coalesce(o.shipping_address ->> 'recipient_name', '') || chr(10) ||
    coalesce(o.shipping_address ->> 'phone', '');
$$;

CREATE INDEX IF NOT EXISTS idx_orders_search_trgm
  ON public.orders USING gin (private.order_search_text(orders) extensions.gin_trgm_ops);

-- Supporting B-tree indexes for default/filtered pagination & quick search
CREATE INDEX IF NOT EXISTS idx_orders_placed_at_desc
  ON public.orders (placed_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_channel_placed_at
  ON public.orders (channel, placed_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_payment_status_placed_at
  ON public.orders (payment_status, placed_at DESC);

CREATE INDEX IF NOT EXISTS idx_order_events_partial_delivered
  ON public.order_events (order_id)
  WHERE event_type = 'courier_status_partial_delivered'
     OR to_value = 'partially_delivered';

CREATE INDEX IF NOT EXISTS idx_products_slug_trgm
  ON public.products USING gin (slug extensions.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_profiles_full_name_trgm
  ON public.profiles USING gin (full_name extensions.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_profiles_phone_trgm
  ON public.profiles USING gin (phone extensions.gin_trgm_ops);

-- -----------------------------------------------------------------------------
-- 2. CONSOLIDATED SINGLE-ROUNDTRIP ADMIN ORDER SEARCH RPC
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_search_orders(
  p_page             integer     DEFAULT 1,
  p_page_size        integer     DEFAULT 10,
  p_status           text        DEFAULT 'all',
  p_channel          text        DEFAULT 'all',
  p_payment          text        DEFAULT 'all',
  p_search           text        DEFAULT '',
  p_sort_by          text        DEFAULT 'placed_at',
  p_sort_order       text        DEFAULT 'desc',
  p_start_at         timestamptz DEFAULT NULL,
  p_end_at           timestamptz DEFAULT NULL,
  p_reprint_required boolean     DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_page             integer := greatest(1, coalesce(p_page, 1));
  v_page_size        integer := least(100, greatest(1, coalesce(p_page_size, 10)));
  v_offset           integer := (v_page - 1) * v_page_size;
  v_status           text    := nullif(trim(coalesce(p_status, 'all')), '');
  v_channel          text    := nullif(trim(coalesce(p_channel, 'all')), '');
  v_payment          text    := nullif(trim(coalesce(p_payment, 'all')), '');
  v_raw_search       text    := trim(coalesce(p_search, ''));
  v_hash_stripped    text    := regexp_replace(v_raw_search, '^#+', '');
  v_search_digits    text    := regexp_replace(v_raw_search, '\D', '', 'g');
  v_is_searching     boolean := (v_raw_search <> '');
  v_escaped_search   text;
  v_pattern          text;
  v_hash_pattern     text;
  v_digits_pattern   text;
  v_use_digits_match boolean := false;
  v_sort_col         text;
  v_sort_dir         text;
  v_partial_ids      uuid[];
  v_total_count      bigint  := 0;
  v_status_counts    jsonb;
  v_total_revenue    numeric(14,2) := 0;
  v_paged_ids        uuid[];
  v_orders_json      jsonb;
  v_siblings_json    jsonb;
  v_phone_variants   text[];
  v_order_clause     text;
BEGIN
  IF NOT private.can_manage_orders() THEN
    RAISE EXCEPTION 'FORBIDDEN: staff access required' USING errcode = 'P0001';
  END IF;

  v_status  := coalesce(v_status, 'all');
  v_channel := coalesce(v_channel, 'all');
  v_payment := coalesce(v_payment, 'all');

  -- Fetch partial-delivery order IDs once using partial index idx_order_events_partial_delivered
  SELECT coalesce(array_agg(DISTINCT oe.order_id), ARRAY[]::uuid[])
  INTO v_partial_ids
  FROM public.order_events oe
  WHERE oe.event_type = 'courier_status_partial_delivered'
     OR oe.to_value = 'partially_delivered';

  -- Escape LIKE special characters so % and _ in search terms match literally
  IF v_is_searching THEN
    v_escaped_search := replace(replace(replace(v_raw_search, '\', '\\'), '%', '\%'), '_', '\_');
    v_pattern := '%' || v_escaped_search || '%';

    IF v_hash_stripped <> '' AND v_hash_stripped <> v_raw_search THEN
      v_hash_pattern := '%' || replace(replace(replace(v_hash_stripped, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    ELSE
      v_hash_pattern := NULL;
    END IF;

    -- Support formatted phone searches like "01712-345678" or "0171 234 5678"
    IF length(v_search_digits) >= 6
       AND v_raw_search ~ '^[+\d\s\-()]+$'
       AND v_search_digits <> v_raw_search THEN
      v_use_digits_match := true;
      v_digits_pattern := '%' || v_search_digits || '%';
    END IF;
  END IF;

  -- Whitelist sort column
  v_sort_col := CASE trim(coalesce(p_sort_by, 'placed_at'))
    WHEN 'id'                 THEN 'order_number'
    WHEN 'order_number'       THEN 'order_number'
    WHEN 'date'               THEN 'placed_at'
    WHEN 'placed_at'          THEN 'placed_at'
    WHEN 'customer'           THEN 'customer_name'
    WHEN 'customer_name'      THEN 'customer_name'
    WHEN 'grand_total'        THEN 'grand_total'
    WHEN 'status'             THEN 'status'
    WHEN 'payment'            THEN 'payment_status'
    WHEN 'payment_status'     THEN 'payment_status'
    WHEN 'fulfillment'        THEN 'fulfillment_status'
    WHEN 'fulfillment_status' THEN 'fulfillment_status'
    WHEN 'method'             THEN 'payment_method'
    WHEN 'payment_method'     THEN 'payment_method'
    WHEN 'channel'            THEN 'channel'
    WHEN 'sending_date'       THEN 'sending_date'
    WHEN 'is_urgent'          THEN 'is_urgent'
    WHEN 'is_paused'          THEN 'is_paused'
    ELSE 'placed_at'
  END;

  v_sort_dir := CASE WHEN lower(trim(coalesce(p_sort_order, 'desc'))) = 'asc' THEN 'ASC' ELSE 'DESC' END;

  -- Build dynamic ORDER BY using CTE alias (sort_val / placed_at)
  IF v_sort_col = 'placed_at' THEN
    v_order_clause := format('o.placed_at %s, o.id %s', v_sort_dir, v_sort_dir);
  ELSE
    v_order_clause := format('o.sort_val %s NULLS LAST, o.placed_at DESC, o.id DESC', v_sort_dir);
  END IF;

  IF v_is_searching THEN
    -- Single-scan search path: evaluate search predicate ONCE into MATERIALIZED CTE,
    -- then compute status_counts, total_revenue, total_count, and paged IDs from it.
    EXECUTE format(
      $sql$
      WITH base_matches AS MATERIALIZED (
        SELECT
          o.id,
          o.status,
          o.grand_total,
          o.reprint_required,
          o.is_paused,
          o.placed_at,
          o.%I AS sort_val
        FROM public.orders o
        WHERE ($3 = 'all' OR o.channel = $3)
          AND ($4 = 'all' OR o.payment_status::text = $4)
          AND (
            private.order_search_text(o) ILIKE $5 ESCAPE '\'
            OR ($6 IS NOT NULL AND o.order_number ILIKE $6 ESCAPE '\')
            OR ($7 AND (
              o.customer_phone ILIKE $8 ESCAPE '\'
              OR o.shipping_phone ILIKE $8 ESCAPE '\'
              OR o.customer_alternative_phone ILIKE $8 ESCAPE '\'
            ))
          )
      ),
      stats AS (
        SELECT
          jsonb_build_object(
            'all', count(*),
            'reprint_required', count(*) FILTER (
              WHERE b.reprint_required = true
                AND b.status NOT IN ('cancelled', 'returned', 'delivered')
            ),
            'paused', count(*) FILTER (
              WHERE b.is_paused = true
                AND b.status NOT IN ('shipped', 'delivered', 'cancelled', 'returned')
            ),
            'incomplete_order', count(*) FILTER (WHERE b.status = 'incomplete_order'),
            'pending',          count(*) FILTER (WHERE b.status = 'pending'),
            'confirmed',        count(*) FILTER (WHERE b.status = 'confirmed'),
            'processing',       count(*) FILTER (WHERE b.status = 'processing'),
            'shipped',          count(*) FILTER (WHERE b.status = 'shipped'),
            'delivered',        count(*) FILTER (WHERE b.status = 'delivered'),
            'partially_delivered', count(*) FILTER (
              WHERE b.status = 'delivered' AND b.id = ANY($11)
            ),
            'cancelled',        count(*) FILTER (WHERE b.status = 'cancelled'),
            'returned',         count(*) FILTER (WHERE b.status = 'returned')
          ) AS status_counts,
          coalesce(sum(b.grand_total) FILTER (
            WHERE b.status NOT IN ('cancelled', 'returned', 'incomplete_order')
          ), 0) AS total_revenue
        FROM base_matches b
      ),
      filtered AS (
        SELECT b.id, b.sort_val, b.placed_at
        FROM base_matches b
        WHERE
          (
            CASE
              WHEN $1 = 'reprint_required' THEN b.reprint_required = true AND b.status NOT IN ('cancelled', 'returned', 'delivered')
              WHEN $1 = 'paused'           THEN b.is_paused = true AND b.status NOT IN ('shipped', 'delivered', 'cancelled', 'returned')
              WHEN $1 = 'partially_delivered' THEN b.status = 'delivered' AND b.id = ANY($11)
              WHEN $1 <> 'all'             THEN b.status::text = $1
              ELSE true
            END
          )
          AND (
            $2 IS NULL
            OR (b.reprint_required = $2 AND ($2 = false OR b.status NOT IN ('cancelled', 'returned', 'delivered')))
          )
      ),
      paged AS (
        SELECT id
        FROM filtered o
        ORDER BY %s
        LIMIT $9 OFFSET $10
      )
      SELECT
        (SELECT status_counts FROM stats),
        (SELECT total_revenue FROM stats),
        (SELECT count(*) FROM filtered),
        array(SELECT id FROM paged)
      $sql$,
      v_sort_col,
      v_order_clause
    )
    INTO v_status_counts, v_total_revenue, v_total_count, v_paged_ids
    USING
      v_status,           -- $1
      p_reprint_required, -- $2
      v_channel,          -- $3
      v_payment,          -- $4
      v_pattern,          -- $5
      v_hash_pattern,     -- $6
      v_use_digits_match, -- $7
      v_digits_pattern,   -- $8
      v_page_size,        -- $9
      v_offset,           -- $10
      v_partial_ids;      -- $11
  ELSE
    -- Non-search browse path: date-window stats + indexed filtered pagination
    SELECT
      jsonb_build_object(
        'all', count(*),
        'reprint_required', count(*) FILTER (
          WHERE o.reprint_required = true
            AND o.status NOT IN ('cancelled', 'returned', 'delivered')
        ),
        'paused', count(*) FILTER (
          WHERE o.is_paused = true
            AND o.status NOT IN ('shipped', 'delivered', 'cancelled', 'returned')
        ),
        'incomplete_order', count(*) FILTER (WHERE o.status = 'incomplete_order'),
        'pending',          count(*) FILTER (WHERE o.status = 'pending'),
        'confirmed',        count(*) FILTER (WHERE o.status = 'confirmed'),
        'processing',       count(*) FILTER (WHERE o.status = 'processing'),
        'shipped',          count(*) FILTER (WHERE o.status = 'shipped'),
        'delivered',        count(*) FILTER (WHERE o.status = 'delivered'),
        'partially_delivered', count(*) FILTER (
          WHERE o.status = 'delivered' AND o.id = ANY(v_partial_ids)
        ),
        'cancelled',        count(*) FILTER (WHERE o.status = 'cancelled'),
        'returned',         count(*) FILTER (WHERE o.status = 'returned')
      ),
      coalesce(sum(o.grand_total) FILTER (
        WHERE o.status NOT IN ('cancelled', 'returned', 'incomplete_order')
      ), 0)
    INTO v_status_counts, v_total_revenue
    FROM public.orders o
    WHERE (p_start_at IS NULL OR o.placed_at >= p_start_at)
      AND (p_end_at IS NULL OR o.placed_at <= p_end_at);

    EXECUTE format(
      $sql$
      WITH filtered AS (
        SELECT o.id, o.%I AS sort_val, o.placed_at
        FROM public.orders o
        WHERE
          (
            CASE
              WHEN $1 = 'reprint_required' THEN o.reprint_required = true AND o.status NOT IN ('cancelled', 'returned', 'delivered')
              WHEN $1 = 'paused'           THEN o.is_paused = true AND o.status NOT IN ('shipped', 'delivered', 'cancelled', 'returned')
              WHEN $1 = 'partially_delivered' THEN o.status = 'delivered' AND o.id = ANY($9)
              WHEN $1 <> 'all'             THEN o.status::text = $1
              ELSE true
            END
          )
          AND (
            $2 IS NULL
            OR (o.reprint_required = $2 AND ($2 = false OR o.status NOT IN ('cancelled', 'returned', 'delivered')))
          )
          AND ($3 = 'all' OR o.channel = $3)
          AND ($4 = 'all' OR o.payment_status::text = $4)
          AND ($5 IS NULL OR o.placed_at >= $5)
          AND ($6 IS NULL OR o.placed_at <= $6)
      ),
      paged AS (
        SELECT id
        FROM filtered o
        ORDER BY %s
        LIMIT $7 OFFSET $8
      )
      SELECT
        (SELECT count(*) FROM filtered),
        array(SELECT id FROM paged)
      $sql$,
      v_sort_col,
      v_order_clause
    )
    INTO v_total_count, v_paged_ids
    USING
      v_status,           -- $1
      p_reprint_required, -- $2
      v_channel,          -- $3
      v_payment,          -- $4
      p_start_at,         -- $5
      p_end_at,           -- $6
      v_page_size,        -- $7
      v_offset,           -- $8
      v_partial_ids;      -- $9
  END IF;

  -- 4. Hydrate ONLY the paged orders (preserving exact sort order via array_position)
  IF coalesce(array_length(v_paged_ids, 1), 0) = 0 THEN
    v_orders_json := '[]'::jsonb;
    v_siblings_json := '[]'::jsonb;
  ELSE
    SELECT coalesce(
      jsonb_agg(
        (
          to_jsonb(o)
          || jsonb_build_object(
            'order_items', coalesce((
              SELECT jsonb_agg(
                to_jsonb(oi)
                || jsonb_build_object(
                  'products', CASE WHEN p.id IS NOT NULL THEN jsonb_build_object('id', p.id, 'name', p.name, 'name_bn', p.name_bn) ELSE NULL END,
                  'product_variants', CASE WHEN pv.id IS NOT NULL THEN jsonb_build_object(
                    'id', pv.id,
                    'name', pv.name,
                    'name_bn', pv.name_bn,
                    'weight_grams', pv.weight_grams,
                    'is_combo', pv.is_combo,
                    'products', CASE WHEN vp.id IS NOT NULL THEN jsonb_build_object('id', vp.id, 'name', vp.name, 'name_bn', vp.name_bn) ELSE NULL END
                  ) ELSE NULL END,
                  'is_combo', coalesce(oi.is_combo, pv.is_combo, false),
                  'combo_components', CASE
                    WHEN oi.combo_components IS NOT NULL AND jsonb_typeof(oi.combo_components) = 'array' AND jsonb_array_length(oi.combo_components) > 0
                      THEN oi.combo_components
                    WHEN coalesce(pv.is_combo, false) = true AND oi.variant_id IS NOT NULL
                      THEN coalesce((
                        SELECT jsonb_agg(jsonb_build_object(
                          'id', ci.id,
                          'component_variant_id', ci.component_variant_id,
                          'product_id', cv.product_id,
                          'sku', cv.sku,
                          'product_name', cp.name,
                          'product_name_bn', cp.name_bn,
                          'variant_name', cv.name,
                          'variant_name_bn', cv.name_bn,
                          'quantity', ci.quantity,
                          'unit_price', cv.price,
                          'weight_grams', cv.weight_grams,
                          'pack_type', cv.pack_type,
                          'net_quantity', cv.net_quantity,
                          'net_unit', cv.net_unit
                        ) ORDER BY ci.sort_order, ci.created_at)
                        FROM public.combo_items ci
                        JOIN public.product_variants cv ON cv.id = ci.component_variant_id
                        JOIN public.products cp ON cp.id = cv.product_id
                        WHERE ci.combo_variant_id = oi.variant_id
                      ), '[]'::jsonb)
                    ELSE '[]'::jsonb
                  END
                )
                ORDER BY oi.created_at ASC, oi.id ASC
              )
              FROM public.order_items oi
              LEFT JOIN public.products p ON p.id = oi.product_id
              LEFT JOIN public.product_variants pv ON pv.id = oi.variant_id
              LEFT JOIN public.products vp ON vp.id = pv.product_id
              WHERE oi.order_id = o.id
            ), '[]'::jsonb),
            'order_events', coalesce((
              SELECT jsonb_agg(to_jsonb(oe) ORDER BY oe.created_at ASC, oe.id ASC)
              FROM public.order_events oe
              WHERE oe.order_id = o.id
            ), '[]'::jsonb),
            'order_notes', coalesce((
              SELECT jsonb_agg(to_jsonb(onote) ORDER BY onote.created_at DESC, onote.id DESC)
              FROM public.order_notes onote
              WHERE onote.order_id = o.id
            ), '[]'::jsonb)
          )
        )
        ORDER BY array_position(v_paged_ids, o.id)
      ),
      '[]'::jsonb
    )
    INTO v_orders_json
    FROM public.orders o
    WHERE o.id = ANY(v_paged_ids);

    -- 5. Fetch all phone variants for the paged orders and resolve live sibling orders in SQL
    WITH paged_phones AS (
      SELECT DISTINCT
        coalesce(
          nullif(trim(o.customer_phone), ''),
          nullif(trim(o.shipping_phone), ''),
          nullif(trim(o.shipping_address ->> 'phone'), '')
        ) AS raw_phone
      FROM public.orders o
      WHERE o.id = ANY(v_paged_ids)
    ),
    phone_keys AS (
      SELECT DISTINCT
        raw_phone,
        regexp_replace(raw_phone, '\D', '', 'g') AS digits
      FROM paged_phones
      WHERE raw_phone IS NOT NULL
    ),
    variants AS (
      SELECT raw_phone AS v FROM phone_keys
      UNION
      SELECT '+880' || right(digits, 10) FROM phone_keys WHERE length(digits) >= 10 AND right(digits, 10) ~ '^1[3-9]\d{8}$'
      UNION
      SELECT '0' || right(digits, 10) FROM phone_keys WHERE length(digits) >= 10 AND right(digits, 10) ~ '^1[3-9]\d{8}$'
      UNION
      SELECT '880' || right(digits, 10) FROM phone_keys WHERE length(digits) >= 10 AND right(digits, 10) ~ '^1[3-9]\d{8}$'
      UNION
      SELECT right(digits, 10) FROM phone_keys WHERE length(digits) >= 10 AND right(digits, 10) ~ '^1[3-9]\d{8}$'
    )
    SELECT coalesce(array_agg(v), ARRAY[]::text[])
    INTO v_phone_variants
    FROM variants
    WHERE v IS NOT NULL AND v <> '';

    IF coalesce(array_length(v_phone_variants, 1), 0) > 0 THEN
      WITH matched_siblings AS (
        (
          SELECT s.id, s.order_number, s.status, s.payment_status, s.grand_total,
                 s.amount_paid, s.placed_at, s.created_at, s.customer_phone,
                 s.shipping_phone, s.customer_name
          FROM public.orders s
          WHERE s.customer_phone = ANY(v_phone_variants)
          ORDER BY s.placed_at DESC, s.created_at DESC
          LIMIT 500
        )
        UNION
        (
          SELECT s.id, s.order_number, s.status, s.payment_status, s.grand_total,
                 s.amount_paid, s.placed_at, s.created_at, s.customer_phone,
                 s.shipping_phone, s.customer_name
          FROM public.orders s
          WHERE (s.customer_phone IS NULL OR s.customer_phone = '')
            AND s.shipping_phone = ANY(v_phone_variants)
          ORDER BY s.placed_at DESC, s.created_at DESC
          LIMIT 100
        )
      )
      SELECT coalesce(
        jsonb_agg(
          jsonb_build_object(
            'id', ms.id,
            'order_number', ms.order_number,
            'status', ms.status,
            'payment_status', ms.payment_status,
            'grand_total', ms.grand_total,
            'amount_paid', ms.amount_paid,
            'placed_at', ms.placed_at,
            'created_at', ms.created_at,
            'customer_phone', ms.customer_phone,
            'shipping_phone', ms.shipping_phone,
            'customer_name', ms.customer_name,
            'order_events', coalesce((
              SELECT jsonb_agg(
                jsonb_build_object(
                  'event_type', oe.event_type,
                  'to_value', oe.to_value,
                  'message', oe.message
                )
              )
              FROM public.order_events oe
              WHERE oe.order_id = ms.id
                AND (
                  oe.event_type = 'courier_status_partial_delivered'
                  OR oe.to_value = 'partially_delivered'
                  OR oe.message ILIKE '%partial%'
                )
            ), '[]'::jsonb)
          )
          ORDER BY ms.placed_at DESC, ms.created_at DESC
        ),
        '[]'::jsonb
      )
      INTO v_siblings_json
      FROM matched_siblings ms;
    ELSE
      v_siblings_json := '[]'::jsonb;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'orders', v_orders_json,
    'sibling_orders', v_siblings_json,
    'total_count', v_total_count,
    'status_counts', v_status_counts,
    'total_revenue', v_total_revenue
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_search_orders(
  integer, integer, text, text, text, text, text, text, timestamptz, timestamptz, boolean
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.admin_search_orders(
  integer, integer, text, text, text, text, text, text, timestamptz, timestamptz, boolean
) TO authenticated, service_role;

COMMIT;
