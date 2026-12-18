-- Migration: Add BD Courier multi-courier delivery history columns to customer_delivery_reports
ALTER TABLE public.customer_delivery_reports
  ADD COLUMN IF NOT EXISTS bdcourier_couriers JSONB,
  ADD COLUMN IF NOT EXISTS bdcourier_summary JSONB,
  ADD COLUMN IF NOT EXISTS bdcourier_reports JSONB DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS bdcourier_total_parcel INT,
  ADD COLUMN IF NOT EXISTS bdcourier_success_parcel INT,
  ADD COLUMN IF NOT EXISTS bdcourier_cancelled_parcel INT,
  ADD COLUMN IF NOT EXISTS bdcourier_success_ratio NUMERIC(5, 2),
  ADD COLUMN IF NOT EXISTS bdcourier_raw_response JSONB,
  ADD COLUMN IF NOT EXISTS bdcourier_updated_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_customer_delivery_reports_bdcourier_updated_at
  ON public.customer_delivery_reports (bdcourier_updated_at);
