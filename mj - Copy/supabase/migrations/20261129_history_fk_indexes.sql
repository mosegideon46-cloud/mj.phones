-- Index audit follow-up: cover the new history tables' user foreign keys.
CREATE INDEX IF NOT EXISTS order_status_history_changed_by_idx
  ON public.order_status_history (changed_by);
CREATE INDEX IF NOT EXISTS doorstep_booking_updates_updated_by_idx
  ON public.doorstep_booking_updates (updated_by);
