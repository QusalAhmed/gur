-- =============================================================================
-- Migration: Exempt delivered orders from reprint_required detection
-- Timestamp: 2026-12-08
-- Description:
--   1. Updates public.check_order_reprint_required() so finalized/post-delivery
--      orders ('cancelled', 'returned', 'delivered' - including partial
--      deliveries persisted as 'delivered') never get flagged reprint_required
--      when COD settles to 0 on delivery.
--   2. Clears stale reprint_required = true flags on existing finalized orders.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.check_order_reprint_required()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_curr_snap jsonb;
  v_diffs jsonb;
BEGIN
  -- Finalized or post-delivery orders do not require shipping label reprint
  IF NEW.status IN ('cancelled', 'returned', 'delivered') THEN
    NEW.reprint_required := false;
    RETURN NEW;
  END IF;

  -- Only active pre-delivery orders that have been printed can require a reprint
  IF NEW.printed_at IS NOT NULL AND NEW.printed_courier_snapshot IS NOT NULL THEN
    v_curr_snap := public.build_order_courier_snapshot(NEW);
    v_diffs := public.get_order_courier_print_diff(v_curr_snap, NEW.printed_courier_snapshot);

    IF jsonb_array_length(v_diffs) > 0 THEN
      NEW.reprint_required := true;
    ELSE
      NEW.reprint_required := false;
    END IF;
  ELSE
    NEW.reprint_required := false;
  END IF;

  RETURN NEW;
END;
$$;

-- Clear stale reprint_required flags on already delivered, cancelled, or returned orders
UPDATE public.orders
   SET reprint_required = false
 WHERE reprint_required = true
   AND status IN ('cancelled', 'returned', 'delivered');

COMMIT;
