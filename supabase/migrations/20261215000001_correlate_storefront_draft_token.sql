-- =============================================================================
-- Migration: Correlate Storefront Draft & Pending Orders via draft_token
-- Timestamp: 2026-12-15
-- Description:
--   1. Adds nullable uuid column `draft_token` to `public.orders` with a partial
--      unique index (`WHERE draft_token IS NOT NULL`) so concurrent in-flight
--      incomplete draft autosaves and final order submissions atomically converge
--      onto a single order row without delaying checkout submission.
--   2. Drops the unused legacy 30-arg `process_storefront_order` overload (which
--      carried PUBLIC/anon execute grants) and updates `public.process_storefront_order`
--      with `p_draft_token uuid DEFAULT NULL`.
--   3. Uses transaction-scoped advisory locking on `p_draft_token` so out-of-order
--      or cross-instance requests serialize cleanly:
--      - If an `incomplete_order` exists for `p_draft_token`, updating or upgrading
--        it succeeds even if the customer corrected a phone typo while in draft state.
--      - If a `pending` (or further-progressed) order already exists for `p_draft_token`,
--        a late `incomplete_order` save is safely ignored as a non-mutating no-op.
--      - Preserves `p_order_id` + `customer_phone` ownership rules and multi-order
--        per phone support when `p_draft_token` is omitted or rotated.
-- =============================================================================

BEGIN;

-- 1. Add draft_token column and unique partial index on public.orders
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS draft_token uuid;

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_draft_token_unique
  ON public.orders (draft_token)
  WHERE draft_token IS NOT NULL;

-- 2. Drop legacy 30-arg overload and prior 12-arg signature
DROP FUNCTION IF EXISTS public.process_storefront_order(
  uuid, text, text, text, text, text, text, text, text, text, text, numeric,
  text, jsonb, uuid, numeric, text, timestamptz, timestamptz, timestamptz,
  text, text, text, integer, text, timestamptz, timestamptz, uuid, jsonb, jsonb
);

DROP FUNCTION IF EXISTS public.process_storefront_order(
  uuid, text, text, text, text, text, text, jsonb, text, text, text, numeric
);

-- 3. Create updated 13-arg public.process_storefront_order with p_draft_token
CREATE OR REPLACE FUNCTION public.process_storefront_order(
  p_order_id                 uuid DEFAULT NULL,
  p_status                   text DEFAULT 'pending',
  p_customer_phone           text DEFAULT NULL,
  p_customer_name            text DEFAULT NULL,
  p_delivery_zone            text DEFAULT NULL,
  p_address_line             text DEFAULT NULL,
  p_customer_note            text DEFAULT NULL,
  p_items                    jsonb DEFAULT '[]'::jsonb,
  p_division                 text DEFAULT NULL,
  p_district                 text DEFAULT NULL,
  p_courier_name             text DEFAULT NULL,
  p_expected_shipping_total  numeric DEFAULT NULL,
  p_draft_token              uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_phone                   text;
  v_raw_digits              text;
  v_final_status            text;
  v_existing                public.orders%ROWTYPE;
  v_effective_draft_token   uuid := p_draft_token;
  v_order_id                uuid;
  v_order_number            text;
  v_public_token            uuid;
  v_customer_id             uuid;
  v_matched_user_id         uuid;
  v_resolved_customer_name  text;
  v_resolved_address_line   text;
  v_resolved_customer_note  text;
  v_resolved_district       text := '';
  v_resolved_division       text := '';
  v_resolved_method_name    text := NULL;
  v_inside_fee              numeric(14,2) := 70;
  v_outside_fee             numeric(14,2) := 130;
  v_free_shipping_enabled   boolean := false;
  v_free_shipping_threshold numeric(14,2) := 0;
  v_base_shipping           numeric(14,2) := 0;
  v_shipping_total          numeric(14,2) := 0;
  v_subtotal                numeric(14,2) := 0;
  v_grand_total             numeric(14,2) := 0;
  v_total_weight_grams      integer := 0;
  v_shipping_address        jsonb;
  v_item_count              integer := 0;
  v_item                    jsonb;
  v_resolved_items          jsonb := '[]'::jsonb;
  v_resolved_item           jsonb;
  v_qty                     numeric(12,3);
  v_unit_price              numeric(12,2);
  v_tier_price              numeric(12,2);
  v_valid_product_id        uuid;
  v_valid_variant_id        uuid;
  v_candidate_prod_id       text;
  v_candidate_var_id        text;
  v_sku                     text;
  v_prod_name               text;
  v_var_name                text;
  v_is_combo                boolean := false;
  v_item_weight_grams       integer := 0;
  v_combo_components        jsonb := '[]'::jsonb;
  v_calc_combo_weight       integer := 0;
  v_was_incomplete          boolean := false;
  v_was_pending             boolean := false;
  v_has_other_orders        boolean := false;
  v_other_order_numbers     text[] := '{}';
  v_other_orders_json       jsonb := '[]'::jsonb;
  v_var_rec                 record;
BEGIN
  -- 1. Validate & normalize phone number
  v_raw_digits := regexp_replace(coalesce(p_customer_phone, ''), '\D', '', 'g');
  IF v_raw_digits ~ '^1[3-9]\d{8}$' THEN
    v_phone := '+880' || v_raw_digits;
  ELSIF v_raw_digits ~ '^01[3-9]\d{8}$' THEN
    v_phone := '+88' || v_raw_digits;
  ELSIF v_raw_digits ~ '^8801[3-9]\d{8}$' THEN
    v_phone := '+' || v_raw_digits;
  ELSE
    RAISE EXCEPTION 'INVALID_PHONE: Valid Bangladeshi mobile phone number required' USING errcode = 'P0001';
  END IF;

  -- 2. Validate target status
  v_final_status := coalesce(nullif(trim(p_status), ''), 'pending');
  IF v_final_status NOT IN ('incomplete_order', 'pending') THEN
    v_final_status := 'pending';
  END IF;

  -- 3. Transaction-scoped serialization on draft_token + correlated row lookup
  IF p_draft_token IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(
      ('x' || substr(replace(p_draft_token::text, '-', ''), 1, 16))::bit(64)::bigint
    );

    SELECT * INTO v_existing
      FROM public.orders
     WHERE draft_token = p_draft_token
       FOR UPDATE;

    IF FOUND THEN
      IF v_existing.status::text = 'incomplete_order' THEN
        -- Active incomplete draft matched by session draft_token (even if customer fixed a phone typo)
        NULL;
      ELSIF v_existing.status::text = 'pending' THEN
        IF v_final_status = 'incomplete_order' THEN
          -- Never downgrade or mutate an already-pending order on a late draft autosave
          IF v_existing.customer_phone = v_phone THEN
            SELECT coalesce(array_agg(o.order_number ORDER BY o.created_at DESC), '{}'),
                   coalesce(jsonb_agg(
                     jsonb_build_object(
                       'order_number', o.order_number,
                       'status', o.status,
                       'grand_total', o.grand_total,
                       'item_count', (SELECT coalesce(sum(quantity), 0) FROM public.order_items WHERE order_id = o.id),
                       'created_at', o.created_at
                     ) ORDER BY o.created_at DESC
                   ), '[]'::jsonb)
              INTO v_other_order_numbers, v_other_orders_json
              FROM public.orders o
             WHERE o.customer_phone = v_phone
               AND o.id <> v_existing.id;

            IF array_length(v_other_order_numbers, 1) > 0 THEN
              v_has_other_orders := true;
            END IF;

            RETURN jsonb_build_object(
              'success', true,
              'order_id', v_existing.id,
              'order_number', v_existing.order_number,
              'public_token', v_existing.public_token,
              'customer_id', v_existing.customer_id,
              'status', 'pending',
              'grand_total', v_existing.grand_total,
              'subtotal', v_existing.subtotal,
              'shipping_total', v_existing.shipping_total,
              'customer_name', v_existing.customer_name,
              'phone', v_existing.customer_phone,
              'delivery_zone', v_existing.shipping_address->>'zone',
              'item_count', 0,
              'was_pending_updated', false,
              'was_incomplete_upgraded', false,
              'ignored_late_draft', true,
              'has_other_orders', v_has_other_orders,
              'other_orders', v_other_orders_json,
              'other_order_numbers', to_jsonb(v_other_order_numbers)
            );
          ELSE
            -- Phone does not match the already-pending order: no-op without leaking PII
            RETURN jsonb_build_object(
              'success', true,
              'order_id', v_existing.id,
              'order_number', v_existing.order_number,
              'status', 'pending',
              'item_count', 0,
              'was_pending_updated', false,
              'was_incomplete_upgraded', false,
              'ignored_late_draft', true,
              'has_other_orders', false
            );
          END IF;
        ELSE
          -- Target is 'pending' and existing is already 'pending'
          IF v_existing.customer_phone <> v_phone THEN
            -- Do not overwrite another phone's pending order; create a fresh order without reusing token
            v_existing := NULL;
            v_effective_draft_token := NULL;
          END IF;
        END IF;
      ELSE
        -- Existing row is already confirmed/processing/shipped/delivered/cancelled/returned
        IF v_final_status = 'incomplete_order' THEN
          RETURN jsonb_build_object(
            'success', true,
            'order_id', v_existing.id,
            'order_number', v_existing.order_number,
            'status', 'pending',
            'item_count', 0,
            'was_pending_updated', false,
            'was_incomplete_upgraded', false,
            'ignored_late_draft', true,
            'has_other_orders', false
          );
        ELSE
          -- Fresh pending submission should not touch a finalized order
          v_existing := NULL;
          v_effective_draft_token := NULL;
        END IF;
      END IF;
    END IF;
  END IF;

  -- Fallback to p_order_id + customer_phone ownership check when not matched by draft_token
  IF v_existing.id IS NULL AND p_order_id IS NOT NULL THEN
    SELECT * INTO v_existing
      FROM public.orders
     WHERE id = p_order_id
       AND customer_phone = v_phone
       FOR UPDATE;

    IF FOUND THEN
      IF v_existing.status::text NOT IN ('incomplete_order', 'pending') THEN
        IF v_final_status = 'incomplete_order' THEN
          RETURN jsonb_build_object(
            'success', true,
            'order_id', v_existing.id,
            'order_number', v_existing.order_number,
            'status', 'pending',
            'item_count', 0,
            'was_pending_updated', false,
            'was_incomplete_upgraded', false,
            'ignored_late_draft', true,
            'has_other_orders', false
          );
        END IF;
        v_existing := NULL;
      ELSIF v_final_status = 'incomplete_order' AND v_existing.status::text = 'pending' THEN
        SELECT coalesce(array_agg(o.order_number ORDER BY o.created_at DESC), '{}'),
               coalesce(jsonb_agg(
                 jsonb_build_object(
                   'order_number', o.order_number,
                   'status', o.status,
                   'grand_total', o.grand_total,
                   'item_count', (SELECT coalesce(sum(quantity), 0) FROM public.order_items WHERE order_id = o.id),
                   'created_at', o.created_at
                 ) ORDER BY o.created_at DESC
               ), '[]'::jsonb)
          INTO v_other_order_numbers, v_other_orders_json
          FROM public.orders o
         WHERE o.customer_phone = v_phone
           AND o.id <> v_existing.id;

        IF array_length(v_other_order_numbers, 1) > 0 THEN
          v_has_other_orders := true;
        END IF;

        RETURN jsonb_build_object(
          'success', true,
          'order_id', v_existing.id,
          'order_number', v_existing.order_number,
          'public_token', v_existing.public_token,
          'customer_id', v_existing.customer_id,
          'status', 'pending',
          'grand_total', v_existing.grand_total,
          'subtotal', v_existing.subtotal,
          'shipping_total', v_existing.shipping_total,
          'customer_name', v_existing.customer_name,
          'phone', v_existing.customer_phone,
          'delivery_zone', v_existing.shipping_address->>'zone',
          'item_count', 0,
          'was_pending_updated', false,
          'was_incomplete_upgraded', false,
          'ignored_late_draft', true,
          'has_other_orders', v_has_other_orders,
          'other_orders', v_other_orders_json,
          'other_order_numbers', to_jsonb(v_other_order_numbers)
        );
      END IF;
    END IF;
  END IF;

  IF v_existing.id IS NOT NULL THEN
    IF v_existing.status::text = 'incomplete_order' THEN
      v_was_incomplete := true;
    ELSIF v_existing.status::text = 'pending' THEN
      v_was_pending := true;
    END IF;
  END IF;

  -- 4. Calculate Other Historical Orders Insights
  SELECT coalesce(array_agg(o.order_number ORDER BY o.created_at DESC), '{}'),
         coalesce(jsonb_agg(
           jsonb_build_object(
             'order_number', o.order_number,
             'status', o.status,
             'grand_total', o.grand_total,
             'item_count', (SELECT coalesce(sum(quantity), 0) FROM public.order_items WHERE order_id = o.id),
             'created_at', o.created_at
           ) ORDER BY o.created_at DESC
         ), '[]'::jsonb)
    INTO v_other_order_numbers, v_other_orders_json
    FROM public.orders o
   WHERE o.customer_phone = v_phone
     AND (v_existing.id IS NULL OR o.id <> v_existing.id);

  IF array_length(v_other_order_numbers, 1) > 0 THEN
    v_has_other_orders := true;
  END IF;

  -- 5. Customer Record Upsert (Never default customer name if left blank)
  v_resolved_customer_name := coalesce(
    nullif(trim(p_customer_name), ''),
    nullif(trim(v_existing.customer_name), 'Customer')
  );

  SELECT id INTO v_matched_user_id
    FROM public.profiles
   WHERE phone = v_phone
   LIMIT 1;

  SELECT id INTO v_customer_id
    FROM public.customers
   WHERE phone = v_phone
   LIMIT 1;

  IF v_customer_id IS NULL THEN
    INSERT INTO public.customers (phone, full_name, user_id, total_orders)
    VALUES (v_phone, v_resolved_customer_name, v_matched_user_id, 0)
    RETURNING id INTO v_customer_id;
  ELSE
    UPDATE public.customers
       SET full_name = coalesce(
             nullif(trim(v_resolved_customer_name), ''),
             nullif(trim(full_name), 'Customer')
           ),
           user_id = coalesce(v_matched_user_id, user_id),
           updated_at = now()
     WHERE id = v_customer_id;
  END IF;

  -- 6. Resolve Items & Authoritative Pricing
  v_item_count := jsonb_array_length(coalesce(p_items, '[]'::jsonb));
  IF v_item_count > 0 THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
      v_qty := coalesce((v_item ->> 'quantity')::numeric, 1);
      IF v_qty <= 0 THEN v_qty := 1; END IF;

      v_candidate_prod_id := nullif(trim(v_item ->> 'product_id'), '');
      v_candidate_var_id  := nullif(trim(v_item ->> 'variant_id'), '');
      v_valid_product_id  := NULL;
      v_valid_variant_id  := NULL;
      v_sku               := NULL;
      v_prod_name         := NULL;
      v_var_name          := NULL;
      v_is_combo          := false;
      v_item_weight_grams := 0;
      v_combo_components  := '[]'::jsonb;
      v_unit_price        := 0;
      v_var_rec           := NULL;

      IF v_candidate_var_id IS NOT NULL AND v_candidate_var_id ~ '^[0-9a-f-]{36}$' THEN
        SELECT pv.id, pv.product_id, pv.name AS variant_name, pv.sku, pv.price, pv.weight_grams,
               p.name AS product_name, coalesce(pv.is_combo, false) AS is_combo
          INTO v_var_rec
          FROM public.product_variants pv
          JOIN public.products p ON p.id = pv.product_id
         WHERE pv.id = v_candidate_var_id::uuid;
      ELSIF v_candidate_prod_id IS NOT NULL AND v_candidate_prod_id ~ '^[0-9a-f-]{36}$' THEN
        SELECT pv.id, pv.product_id, pv.name AS variant_name, pv.sku, pv.price, pv.weight_grams,
               p.name AS product_name, coalesce(pv.is_combo, false) AS is_combo
          INTO v_var_rec
          FROM public.product_variants pv
          JOIN public.products p ON p.id = pv.product_id
         WHERE p.id = v_candidate_prod_id::uuid
         ORDER BY pv.is_default DESC NULLS LAST, pv.sort_order ASC, pv.price ASC
         LIMIT 1;
      END IF;

      IF v_var_rec.id IS NOT NULL THEN
        v_valid_variant_id  := v_var_rec.id;
        v_valid_product_id  := v_var_rec.product_id;
        v_prod_name         := v_var_rec.product_name;
        v_var_name          := coalesce(v_var_rec.variant_name, 'Standard');
        v_sku               := coalesce(v_var_rec.sku, 'MOL-VAR');
        v_item_weight_grams := coalesce(nullif(v_var_rec.weight_grams, 0), 1000);
        v_is_combo          := coalesce(v_var_rec.is_combo, false);

        -- Check tiered pricing
        SELECT pt.unit_price INTO v_tier_price
          FROM public.price_tiers pt
         WHERE pt.variant_id = v_valid_variant_id
           AND pt.min_qty <= v_qty
         ORDER BY pt.min_qty DESC
         LIMIT 1;

        IF v_tier_price IS NOT NULL AND v_tier_price > 0 THEN
          v_unit_price := v_tier_price;
        ELSE
          v_unit_price := coalesce(v_var_rec.price, 0);
        END IF;

        IF v_is_combo THEN
          SELECT coalesce(jsonb_agg(jsonb_build_object(
                   'component_variant_id', ci.component_variant_id,
                   'quantity', ci.quantity,
                   'component_name', p.name || ' (' || coalesce(pv.name, 'Standard') || ')',
                   'component_sku', pv.sku,
                   'weight_grams', coalesce(pv.weight_grams, 0)
                 )), '[]'::jsonb),
                 coalesce(sum(ci.quantity * coalesce(pv.weight_grams, 0)), 0)::integer
            INTO v_combo_components, v_calc_combo_weight
            FROM public.combo_items ci
            JOIN public.product_variants pv ON pv.id = ci.component_variant_id
            JOIN public.products p ON p.id = pv.product_id
           WHERE ci.combo_variant_id = v_valid_variant_id;

          IF v_calc_combo_weight > 0 THEN
            v_item_weight_grams := v_calc_combo_weight;
          END IF;
        END IF;

        v_total_weight_grams := v_total_weight_grams + round(v_item_weight_grams * v_qty);
        v_subtotal := v_subtotal + round(v_unit_price * v_qty, 2);

        v_resolved_items := v_resolved_items || jsonb_build_object(
          'product_id', v_valid_product_id,
          'variant_id', v_valid_variant_id,
          'sku', v_sku,
          'product_name', v_prod_name,
          'variant_name', v_var_name,
          'quantity', v_qty,
          'unit_price', v_unit_price,
          'is_combo', v_is_combo,
          'combo_components', v_combo_components,
          'weight_grams', v_item_weight_grams
        );
      END IF;
    END LOOP;
  END IF;

  -- 7. Shipping Rates Calculation
  v_resolved_district := coalesce(nullif(trim(p_district), ''), v_existing.shipping_address->>'district', '');
  v_resolved_division := coalesce(nullif(trim(p_division), ''), v_existing.shipping_address->>'division', '');

  IF v_existing.id IS NOT NULL AND v_item_count = 0 THEN
    -- Preserve existing draft/pending order totals when updating without items (e.g., phone-only submission)
    v_subtotal       := coalesce(v_existing.subtotal, 0);
    v_shipping_total := coalesce(v_existing.shipping_total, 0);
    v_grand_total    := coalesce(v_existing.grand_total, 0);
  ELSIF v_item_count = 0 THEN
    -- Fresh zero-item phone order
    v_subtotal       := 0;
    v_shipping_total := 0;
    v_grand_total    := 0;
  ELSE
    SELECT coalesce((value #>> '{}')::numeric, 80) INTO v_inside_fee
      FROM public.site_settings WHERE key IN ('shipping.inside_dhaka_fee', 'shipping.inside_dhaka_delivery_fee') LIMIT 1;
    SELECT coalesce((value #>> '{}')::numeric, 130) INTO v_outside_fee
      FROM public.site_settings WHERE key IN ('shipping.outside_dhaka_fee', 'shipping.outside_dhaka_delivery_fee') LIMIT 1;
    SELECT coalesce((value #>> '{}')::boolean, false) INTO v_free_shipping_enabled
      FROM public.site_settings WHERE key = 'shipping.free_delivery_enabled' LIMIT 1;
    SELECT coalesce((value #>> '{}')::numeric, 0) INTO v_free_shipping_threshold
      FROM public.site_settings WHERE key = 'shipping.free_delivery_threshold' LIMIT 1;

    IF lower(trim(v_resolved_district)) = 'dhaka' OR lower(trim(coalesce(nullif(trim(p_delivery_zone), ''), v_existing.shipping_address->>'zone'))) = 'inside_dhaka' THEN
      v_base_shipping := coalesce(v_inside_fee, 80);
    ELSE
      v_base_shipping := coalesce(v_outside_fee, 130);
    END IF;

    IF v_free_shipping_enabled AND v_free_shipping_threshold > 0 AND v_subtotal >= v_free_shipping_threshold THEN
      v_shipping_total := 0;
    ELSIF p_expected_shipping_total IS NOT NULL AND p_expected_shipping_total >= 0 THEN
      v_shipping_total := p_expected_shipping_total;
    ELSE
      v_shipping_total := v_base_shipping;
    END IF;

    v_grand_total := v_subtotal + v_shipping_total;
  END IF;

  v_shipping_address := jsonb_build_object(
    'recipient_name', coalesce(v_resolved_customer_name, ''),
    'phone', v_phone,
    'address_line', coalesce(nullif(trim(p_address_line), ''), v_existing.shipping_address->>'address_line', ''),
    'division', v_resolved_division,
    'district', v_resolved_district,
    'zone', coalesce(nullif(trim(p_delivery_zone), ''), v_existing.shipping_address->>'zone', '')
  );

  v_resolved_customer_note := coalesce(nullif(trim(p_customer_note), ''), v_existing.customer_note);

  IF p_courier_name IS NOT NULL AND length(trim(p_courier_name)) > 0 THEN
    v_resolved_method_name := trim(p_courier_name);
    IF lower(v_resolved_method_name) IN ('courier delivery', 'courier', 'courier service', 'home delivery', 'delivery') THEN
      v_resolved_method_name := NULL;
    END IF;
  ELSE
    v_resolved_method_name := v_existing.shipping_method_name;
  END IF;

  -- 8. Upsert or Insert Order Record
  IF v_existing.id IS NOT NULL THEN
    v_order_id := v_existing.id;
    v_order_number := v_existing.order_number;
    v_public_token := v_existing.public_token;

    UPDATE public.orders
       SET status               = v_final_status::public.order_status,
           customer_phone       = v_phone,
           shipping_phone       = v_phone,
           customer_name        = v_resolved_customer_name,
           customer_id          = v_customer_id,
           shipping_address     = v_shipping_address,
           shipping_method_name = v_resolved_method_name,
           subtotal             = v_subtotal,
           grand_total          = v_grand_total,
           shipping_total       = v_shipping_total,
           total_weight_kg      = CASE WHEN v_item_count = 0 THEN coalesce(v_existing.total_weight_kg, 0) ELSE round(v_total_weight_grams / 1000.0, 3) END,
           customer_note        = v_resolved_customer_note,
           draft_token          = coalesce(draft_token, v_effective_draft_token),
           placed_at            = CASE WHEN v_was_incomplete AND v_final_status = 'pending' THEN now() ELSE placed_at END,
           attribution          = (
                                    coalesce(
                                      CASE
                                        WHEN jsonb_typeof(attribution) = 'object' THEN attribution
                                        ELSE '{}'::jsonb
                                      END,
                                      '{}'::jsonb
                                    )
                                    || jsonb_build_object(
                                         'last_sync_status', v_final_status,
                                         'has_other_orders', v_has_other_orders,
                                         'other_order_numbers', to_jsonb(v_other_order_numbers),
                                         'other_orders', v_other_orders_json
                                       )
                                    || CASE WHEN v_was_incomplete AND v_final_status = 'pending' THEN jsonb_build_object('was_incomplete_upgraded', true) ELSE '{}'::jsonb END
                                    || CASE WHEN v_was_pending AND v_final_status = 'pending' THEN jsonb_build_object('was_pending_updated', true) ELSE '{}'::jsonb END
                                  ),
           updated_at           = now()
     WHERE id = v_order_id;
  ELSE
    INSERT INTO public.orders (
      status,
      payment_status,
      payment_method,
      channel,
      fulfillment_status,
      customer_id,
      customer_phone,
      shipping_phone,
      customer_name,
      shipping_address,
      shipping_method_name,
      subtotal,
      discount_total,
      shipping_total,
      grand_total,
      currency,
      total_weight_kg,
      amount_paid,
      customer_note,
      draft_token,
      attribution
    ) VALUES (
      v_final_status::public.order_status,
      'unpaid'::public.payment_status,
      'cod'::public.payment_method,
      'web',
      'unfulfilled'::public.fulfillment_status,
      v_customer_id,
      v_phone,
      v_phone,
      v_resolved_customer_name,
      v_shipping_address,
      v_resolved_method_name,
      v_subtotal,
      0,
      v_shipping_total,
      v_grand_total,
      'BDT',
      round(v_total_weight_grams / 1000.0, 3),
      0,
      v_resolved_customer_note,
      v_effective_draft_token,
      jsonb_build_object(
        'source', 'direct_storefront_web',
        'client_timestamp', now()::text,
        'zero_items_phone_order', to_jsonb(v_item_count = 0),
        'initial_status', v_final_status,
        'has_other_orders', v_has_other_orders,
        'other_order_numbers', to_jsonb(v_other_order_numbers),
        'other_orders', v_other_orders_json
      )
    )
    RETURNING id, order_number, public_token INTO v_order_id, v_order_number, v_public_token;
  END IF;

  -- 9. Synchronize Line Items & Manage Stock Reservations
  IF v_item_count > 0 THEN
    IF v_existing.id IS NOT NULL AND v_was_pending THEN
      PERFORM private.release_order_stock(v_order_id);
    END IF;

    IF v_existing.id IS NOT NULL THEN
      DELETE FROM public.order_items WHERE order_id = v_order_id;
    END IF;

    FOR v_resolved_item IN SELECT * FROM jsonb_array_elements(v_resolved_items)
    LOOP
      INSERT INTO public.order_items (
        order_id,
        product_id,
        variant_id,
        sku,
        product_name,
        variant_name,
        quantity,
        unit_price,
        is_combo,
        combo_components
      ) VALUES (
        v_order_id,
        (v_resolved_item ->> 'product_id')::uuid,
        (v_resolved_item ->> 'variant_id')::uuid,
        v_resolved_item ->> 'sku',
        v_resolved_item ->> 'product_name',
        v_resolved_item ->> 'variant_name',
        (v_resolved_item ->> 'quantity')::numeric,
        (v_resolved_item ->> 'unit_price')::numeric,
        coalesce((v_resolved_item ->> 'is_combo')::boolean, false),
        coalesce(v_resolved_item -> 'combo_components', '[]'::jsonb)
      );
    END LOOP;

    IF v_final_status = 'pending' THEN
      PERFORM private.reserve_order_stock(v_order_id);
    END IF;
  ELSIF v_existing.id IS NOT NULL AND v_was_incomplete AND v_final_status = 'pending' THEN
    -- Draft already had items; reserve stock when upgraded to pending without new item payload
    PERFORM private.reserve_order_stock(v_order_id);
  END IF;

  -- 10. Handler-Driven Notification: Emit 'order_created' exclusively when customer places a pending order
  IF v_final_status = 'pending' AND (v_existing.id IS NULL OR v_was_incomplete) THEN
    INSERT INTO public.notifications (type, title, message, data)
    VALUES (
      'order_created',
      'New order placed',
      v_order_number || ' · ৳' || v_grand_total::numeric(14,2)::text || ' from ' || coalesce(nullif(trim(v_resolved_customer_name), ''), v_phone),
      jsonb_build_object(
        'order_id', v_order_id,
        'order_number', v_order_number,
        'amount', v_grand_total,
        'customer_name', v_resolved_customer_name,
        'customer_phone', v_phone,
        'status', 'pending',
        'channel', 'web',
        'link', '/admin/orders?search=' || v_order_number
      )
    );
  END IF;

  -- 11. Return authoritative result
  RETURN jsonb_build_object(
    'success', true,
    'order_id', v_order_id,
    'order_number', v_order_number,
    'public_token', v_public_token,
    'customer_id', v_customer_id,
    'status', v_final_status,
    'grand_total', v_grand_total,
    'subtotal', v_subtotal,
    'shipping_total', v_shipping_total,
    'customer_name', v_resolved_customer_name,
    'phone', v_phone,
    'delivery_zone', coalesce(nullif(trim(p_delivery_zone), ''), v_existing.shipping_address->>'zone'),
    'item_count', v_item_count,
    'was_pending_updated', v_was_pending,
    'was_incomplete_upgraded', v_was_incomplete,
    'ignored_late_draft', false,
    'has_other_orders', v_has_other_orders
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.process_storefront_order(uuid, text, text, text, text, text, text, jsonb, text, text, text, numeric, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_storefront_order(uuid, text, text, text, text, text, text, jsonb, text, text, text, numeric, uuid) TO service_role;

COMMIT;
