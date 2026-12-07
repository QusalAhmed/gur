-- =============================================================================
-- Migration: Atomic JSONB merge RPC for orders.attribution
-- Description:
--   Prevents concurrent updates (e.g. SMS dispatch, Meta CAPI tracking,
--   order confirmation link enrichment, and incomplete order notifications)
--   from overwriting sibling keys or nested sub-objects in orders.attribution.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.merge_order_attribution(
  p_order_id uuid,
  p_top_level jsonb DEFAULT '{}'::jsonb,
  p_meta_tracking jsonb DEFAULT NULL,
  p_sms_sent jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_sanitized_top jsonb;
  v_updated jsonb;
BEGIN
  IF p_order_id IS NULL THEN
    RETURN NULL;
  END IF;

  v_sanitized_top := CASE
    WHEN p_top_level IS NOT NULL AND jsonb_typeof(p_top_level) = 'object'
    THEN p_top_level - 'meta_tracking' - 'sms_sent'
    ELSE '{}'::jsonb
  END;

  UPDATE public.orders o
     SET attribution = (
       coalesce(
         CASE
           WHEN jsonb_typeof(o.attribution) = 'object' THEN o.attribution
           ELSE '{}'::jsonb
         END,
         '{}'::jsonb
       )
       || v_sanitized_top
       || CASE
            WHEN p_meta_tracking IS NOT NULL AND jsonb_typeof(p_meta_tracking) = 'object' THEN
              jsonb_build_object(
                'meta_tracking',
                coalesce(
                  CASE
                    WHEN jsonb_typeof(o.attribution -> 'meta_tracking') = 'object'
                    THEN o.attribution -> 'meta_tracking'
                    ELSE '{}'::jsonb
                  END,
                  '{}'::jsonb
                ) || p_meta_tracking
              )
            ELSE '{}'::jsonb
          END
       || CASE
            WHEN p_sms_sent IS NOT NULL AND jsonb_typeof(p_sms_sent) = 'object' THEN
              jsonb_build_object(
                'sms_sent',
                coalesce(
                  CASE
                    WHEN jsonb_typeof(o.attribution -> 'sms_sent') = 'object'
                    THEN o.attribution -> 'sms_sent'
                    ELSE '{}'::jsonb
                  END,
                  '{}'::jsonb
                ) || p_sms_sent
              )
            ELSE '{}'::jsonb
          END
     )
   WHERE o.id = p_order_id
   RETURNING o.attribution INTO v_updated;

  RETURN v_updated;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.merge_order_attribution(uuid, jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merge_order_attribution(uuid, jsonb, jsonb, jsonb) TO service_role;

COMMIT;
