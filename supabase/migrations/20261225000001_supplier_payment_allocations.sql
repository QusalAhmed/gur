-- =============================================================================
-- Migration: Supplier Payment Allocations (Multi-Purchase Payments)
-- Timestamp: 20261225000001
--
-- Adds public.supplier_payment_allocations so a single supplier_payments record
-- (PAY-xxxx) can settle multiple supplier_purchases accurately, keeping payment
-- history and khata clean while preserving exact per-purchase balances.
-- Backfills existing single-purchase links from supplier_payments.purchase_id.
-- Restricted via RLS strictly to owner, admin, and manager (private.is_manager()).
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.supplier_payment_allocations (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id       uuid NOT NULL REFERENCES public.supplier_payments (id) ON DELETE CASCADE,
  purchase_id      uuid NOT NULL REFERENCES public.supplier_purchases (id) ON DELETE RESTRICT,
  allocated_amount numeric(14,2) NOT NULL CHECK (allocated_amount > 0),
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT supplier_payment_allocations_unique_pair UNIQUE (payment_id, purchase_id)
);

CREATE INDEX IF NOT EXISTS supplier_payment_allocations_payment_idx
  ON public.supplier_payment_allocations (payment_id);
CREATE INDEX IF NOT EXISTS supplier_payment_allocations_purchase_idx
  ON public.supplier_payment_allocations (purchase_id);

-- Backfill existing single-purchase links (capping at purchase total so excess stays unallocated advance)
INSERT INTO public.supplier_payment_allocations (payment_id, purchase_id, allocated_amount)
SELECT
  pay.id,
  pay.purchase_id,
  CASE
    WHEN pu.total_amount > 0 THEN LEAST(pay.amount, pu.total_amount)
    ELSE pay.amount
  END
FROM public.supplier_payments pay
JOIN public.supplier_purchases pu ON pu.id = pay.purchase_id
WHERE pay.purchase_id IS NOT NULL
  AND pay.amount > 0
ON CONFLICT (payment_id, purchase_id) DO NOTHING;

-- Audit trigger
DROP TRIGGER IF EXISTS trg_supplier_payment_allocations_audit ON public.supplier_payment_allocations;
CREATE TRIGGER trg_supplier_payment_allocations_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.supplier_payment_allocations
  FOR EACH ROW EXECUTE FUNCTION private.audit_row();

-- Security: privileges & RLS (manager / admin / owner only)
ALTER TABLE public.supplier_payment_allocations ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.supplier_payment_allocations FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.supplier_payment_allocations TO authenticated;
GRANT ALL ON public.supplier_payment_allocations TO service_role;

DROP POLICY IF EXISTS supplier_payment_allocations_manager ON public.supplier_payment_allocations;
CREATE POLICY supplier_payment_allocations_manager ON public.supplier_payment_allocations
  FOR ALL TO authenticated
  USING ((SELECT private.is_manager()))
  WITH CHECK ((SELECT private.is_manager()));

COMMIT;
