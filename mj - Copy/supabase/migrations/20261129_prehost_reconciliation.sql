-- Incremental pre-hosting reconciliation for MH Phones.
-- Preserves all existing tables, rows, and policies; adds history, role-scoped
-- access, inventory integrity, query indexes, and realtime publication entries.

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO authenticated;

CREATE OR REPLACE FUNCTION private.has_role(p_roles text[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = (SELECT auth.uid())
      AND role = ANY (p_roles)
  );
$function$;

CREATE OR REPLACE FUNCTION private.is_owner()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT private.has_role(ARRAY['owner']::text[]);
$function$;

REVOKE ALL ON FUNCTION private.has_role(text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.is_owner() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.has_role(text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_owner() TO authenticated;

-- Move existing RLS and Storage policy checks to the non-exposed helper.
DO $policies$
DECLARE
  policy_row record;
  statement text;
BEGIN
  FOR policy_row IN
    SELECT schemaname, tablename, policyname, qual, with_check
    FROM pg_catalog.pg_policies
    WHERE schemaname IN ('public', 'storage')
      AND (
        COALESCE(qual, '') LIKE '%is_owner()%'
        OR COALESCE(with_check, '') LIKE '%is_owner()%'
      )
  LOOP
    statement := pg_catalog.format(
      'ALTER POLICY %I ON %I.%I',
      policy_row.policyname,
      policy_row.schemaname,
      policy_row.tablename
    );
    IF policy_row.qual IS NOT NULL THEN
      statement := statement || ' USING (' ||
        pg_catalog.replace(policy_row.qual, 'is_owner()', 'private.is_owner()') || ')';
    END IF;
    IF policy_row.with_check IS NOT NULL THEN
      statement := statement || ' WITH CHECK (' ||
        pg_catalog.replace(policy_row.with_check, 'is_owner()', 'private.is_owner()') || ')';
    END IF;
    EXECUTE statement;
  END LOOP;
END;
$policies$;

-- These are trigger/event-trigger entry points, not client RPCs.
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_owner() FROM PUBLIC, anon, authenticated;

-- Keep the self-profile policy index-friendly.
ALTER POLICY "Users can view their own profile"
  ON public.profiles
  USING (id = (SELECT auth.uid()));

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS low_stock_threshold integer NOT NULL DEFAULT 5
  CHECK (low_stock_threshold >= 0);

CREATE TABLE IF NOT EXISTS public.order_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id),
  from_status text,
  to_status text NOT NULL,
  changed_by uuid REFERENCES public.profiles(id),
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.doorstep_booking_updates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES public.doorstep_bookings(id),
  from_status text,
  to_status text NOT NULL,
  updated_by uuid REFERENCES public.profiles(id),
  update_message text,
  is_customer_visible boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.order_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doorstep_booking_updates ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Customers view their own order status history"
  ON public.order_status_history
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.orders o
      JOIN public.customers c ON c.id = o.customer_id
      WHERE o.id = order_id AND c.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY "Owner views order status history"
  ON public.order_status_history
  FOR SELECT TO authenticated
  USING (private.is_owner());

CREATE POLICY "Managers manage order status history"
  ON public.order_status_history
  FOR ALL TO authenticated
  USING (private.has_role(ARRAY['manager']::text[]))
  WITH CHECK (private.has_role(ARRAY['manager']::text[]));

CREATE POLICY "Sales view order status history"
  ON public.order_status_history
  FOR SELECT TO authenticated
  USING (private.has_role(ARRAY['sales']::text[]));

CREATE POLICY "Customers view their own doorstep history"
  ON public.doorstep_booking_updates
  FOR SELECT TO authenticated
  USING (
    is_customer_visible
    AND EXISTS (
      SELECT 1
      FROM public.doorstep_bookings b
      JOIN public.customers c ON c.id = b.customer_id
      WHERE b.id = booking_id AND c.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY "Owner views doorstep history"
  ON public.doorstep_booking_updates
  FOR SELECT TO authenticated
  USING (private.is_owner());

CREATE POLICY "Managers manage doorstep history"
  ON public.doorstep_booking_updates
  FOR ALL TO authenticated
  USING (private.has_role(ARRAY['manager']::text[]))
  WITH CHECK (private.has_role(ARRAY['manager']::text[]));

CREATE POLICY "Assigned technicians view doorstep history"
  ON public.doorstep_booking_updates
  FOR SELECT TO authenticated
  USING (
    private.has_role(ARRAY['technician']::text[])
    AND EXISTS (
      SELECT 1 FROM public.doorstep_bookings b
      WHERE b.id = booking_id AND b.assigned_to = (SELECT auth.uid())
    )
  );

CREATE OR REPLACE FUNCTION private.record_order_events()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  order_line record;
  customer_user_id uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.order_status_history(order_id, from_status, to_status, changed_by, note)
    VALUES (NEW.id, NULL, NEW.status, (SELECT auth.uid()), 'Order received from website.');

    INSERT INTO public.notifications(user_id, title, message, notification_type)
    SELECT p.id, 'New order ' || NEW.order_number,
           'A website order for KSh ' || pg_catalog.to_char(NEW.total_amount, 'FM999,999,990.00') || ' is ready for review.',
           'order'
    FROM public.profiles p
    WHERE p.role = 'owner';

    RETURN NEW;
  END IF;

  IF OLD.status IS DISTINCT FROM NEW.status THEN
    IF OLD.status = 'cancelled' AND NEW.status <> 'cancelled' THEN
      RAISE EXCEPTION USING ERRCODE = '23514',
        MESSAGE = 'Cancelled orders cannot be reopened. Create a new order instead.';
    END IF;

    IF NEW.status = 'cancelled' THEN
      FOR order_line IN
        SELECT oi.product_id, oi.quantity, oi.product_name
        FROM public.order_items oi
        WHERE oi.order_id = NEW.id AND oi.product_id IS NOT NULL
        ORDER BY oi.product_id
      LOOP
        UPDATE public.products
        SET stock_quantity = stock_quantity + order_line.quantity,
            updated_at = pg_catalog.now()
        WHERE id = order_line.product_id;

        INSERT INTO public.stock_movements(product_id, movement_type, quantity, notes, performed_by)
        VALUES (
          order_line.product_id,
          'return',
          order_line.quantity,
          'Stock released for cancelled order ' || NEW.order_number || ' (' || order_line.product_name || ').',
          (SELECT auth.uid())
        );
      END LOOP;
    END IF;

    INSERT INTO public.order_status_history(order_id, from_status, to_status, changed_by, note)
    VALUES (
      NEW.id, OLD.status, NEW.status, (SELECT auth.uid()),
      CASE WHEN NEW.status = 'cancelled' THEN 'Order cancelled; reserved stock was released.'
           ELSE 'Order status updated.' END
    );

    SELECT c.user_id INTO customer_user_id
    FROM public.customers c
    WHERE c.id = NEW.customer_id;

    IF customer_user_id IS NOT NULL THEN
      INSERT INTO public.notifications(user_id, title, message, notification_type)
      VALUES (
        customer_user_id,
        'Order ' || NEW.order_number || ' updated',
        'Your order status is now ' || pg_catalog.replace(NEW.status, '_', ' ') || '.',
        'order'
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.record_order_events() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS orders_record_status_events ON public.orders;
CREATE TRIGGER orders_record_status_events
  AFTER INSERT OR UPDATE OF status ON public.orders
  FOR EACH ROW EXECUTE FUNCTION private.record_order_events();

CREATE OR REPLACE FUNCTION private.record_repair_events()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  customer_user_id uuid;
  visible_status text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.repair_updates(repair_id, status, update_message, updated_by, is_customer_visible)
    VALUES (NEW.id, NEW.status, 'Repair request received.', NULL, true);

    INSERT INTO public.notifications(user_id, title, message, notification_type)
    SELECT p.id, 'New repair ' || NEW.repair_number,
           'A website repair request is ready for review.', 'repair'
    FROM public.profiles p
    WHERE p.role = 'owner';

    RETURN NEW;
  END IF;

  IF OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO public.repair_updates(repair_id, status, update_message, updated_by, is_customer_visible)
    VALUES (
      NEW.id, NEW.status,
      'Repair status updated to ' || pg_catalog.replace(NEW.status, '_', ' ') || '.',
      (SELECT auth.uid()), true
    );

    SELECT c.user_id INTO customer_user_id
    FROM public.customers c
    WHERE c.id = NEW.customer_id;

    IF customer_user_id IS NOT NULL THEN
      INSERT INTO public.notifications(user_id, title, message, notification_type)
      VALUES (
        customer_user_id,
        'Repair ' || NEW.repair_number || ' updated',
        'Your repair status is now ' || pg_catalog.replace(NEW.status, '_', ' ') || '.',
        'repair'
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.record_repair_events() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS repairs_record_status_events ON public.repairs;
CREATE TRIGGER repairs_record_status_events
  AFTER INSERT OR UPDATE OF status ON public.repairs
  FOR EACH ROW EXECUTE FUNCTION private.record_repair_events();

CREATE OR REPLACE FUNCTION private.record_doorstep_events()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  customer_user_id uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.doorstep_booking_updates(booking_id, from_status, to_status, updated_by, update_message)
    VALUES (NEW.id, NULL, NEW.status, (SELECT auth.uid()), 'Doorstep booking received.');

    INSERT INTO public.notifications(user_id, title, message, notification_type)
    SELECT p.id, 'New doorstep booking ' || NEW.booking_number,
           'A website doorstep booking is ready for review.', 'booking'
    FROM public.profiles p
    WHERE p.role = 'owner';

    RETURN NEW;
  END IF;

  IF OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO public.doorstep_booking_updates(booking_id, from_status, to_status, updated_by, update_message)
    VALUES (
      NEW.id, OLD.status, NEW.status, (SELECT auth.uid()),
      'Booking status updated to ' || pg_catalog.replace(NEW.status, '_', ' ') || '.'
    );

    SELECT c.user_id INTO customer_user_id
    FROM public.customers c
    WHERE c.id = NEW.customer_id;

    IF customer_user_id IS NOT NULL THEN
      INSERT INTO public.notifications(user_id, title, message, notification_type)
      VALUES (
        customer_user_id,
        'Booking ' || NEW.booking_number || ' updated',
        'Your doorstep booking status is now ' || pg_catalog.replace(NEW.status, '_', ' ') || '.',
        'booking'
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.record_doorstep_events() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS doorstep_record_status_events ON public.doorstep_bookings;
CREATE TRIGGER doorstep_record_status_events
  AFTER INSERT OR UPDATE OF status ON public.doorstep_bookings
  FOR EACH ROW EXECUTE FUNCTION private.record_doorstep_events();

-- Basic RBAC follows the existing role constraint. Managers can operate business
-- workflows; sales can manage only order status and customer communication; technicians
-- can see and progress only assigned repair and doorstep work.
CREATE POLICY "Owner assigns staff roles"
  ON public.profiles
  FOR UPDATE TO authenticated
  USING (private.is_owner() AND id <> (SELECT auth.uid()) AND role <> 'owner')
  WITH CHECK (
    private.is_owner()
    AND id <> (SELECT auth.uid())
    AND role = ANY (ARRAY['customer','manager','sales','technician']::text[])
  );

CREATE POLICY "Managers view staff profiles"
  ON public.profiles
  FOR SELECT TO authenticated
  USING (
    private.has_role(ARRAY['manager']::text[])
    AND role = ANY (ARRAY['owner','manager','sales','technician']::text[])
  );

CREATE POLICY "Managers manage categories"
  ON public.categories FOR ALL TO authenticated
  USING (private.has_role(ARRAY['manager']::text[]))
  WITH CHECK (private.has_role(ARRAY['manager']::text[]));
CREATE POLICY "Managers manage products"
  ON public.products FOR ALL TO authenticated
  USING (private.has_role(ARRAY['manager']::text[]))
  WITH CHECK (private.has_role(ARRAY['manager']::text[]));
CREATE POLICY "Managers manage product images"
  ON public.product_images FOR ALL TO authenticated
  USING (private.has_role(ARRAY['manager']::text[]))
  WITH CHECK (private.has_role(ARRAY['manager']::text[]));
CREATE POLICY "Managers manage stock movements"
  ON public.stock_movements FOR ALL TO authenticated
  USING (private.has_role(ARRAY['manager']::text[]))
  WITH CHECK (private.has_role(ARRAY['manager']::text[]));
CREATE POLICY "Managers manage customers"
  ON public.customers FOR ALL TO authenticated
  USING (private.has_role(ARRAY['manager']::text[]))
  WITH CHECK (private.has_role(ARRAY['manager']::text[]));
CREATE POLICY "Managers manage customer addresses"
  ON public.customer_addresses FOR ALL TO authenticated
  USING (private.has_role(ARRAY['manager']::text[]))
  WITH CHECK (private.has_role(ARRAY['manager']::text[]));
CREATE POLICY "Managers manage orders"
  ON public.orders FOR ALL TO authenticated
  USING (private.has_role(ARRAY['manager']::text[]))
  WITH CHECK (private.has_role(ARRAY['manager']::text[]));
CREATE POLICY "Managers manage order items"
  ON public.order_items FOR ALL TO authenticated
  USING (private.has_role(ARRAY['manager']::text[]))
  WITH CHECK (private.has_role(ARRAY['manager']::text[]));
CREATE POLICY "Managers manage payments"
  ON public.payments FOR ALL TO authenticated
  USING (private.has_role(ARRAY['manager']::text[]))
  WITH CHECK (private.has_role(ARRAY['manager']::text[]));
CREATE POLICY "Managers manage repairs"
  ON public.repairs FOR ALL TO authenticated
  USING (private.has_role(ARRAY['manager']::text[]))
  WITH CHECK (private.has_role(ARRAY['manager']::text[]));
CREATE POLICY "Managers manage repair updates"
  ON public.repair_updates FOR ALL TO authenticated
  USING (private.has_role(ARRAY['manager']::text[]))
  WITH CHECK (private.has_role(ARRAY['manager']::text[]));
CREATE POLICY "Managers manage repair parts"
  ON public.repair_parts FOR ALL TO authenticated
  USING (private.has_role(ARRAY['manager']::text[]))
  WITH CHECK (private.has_role(ARRAY['manager']::text[]));
CREATE POLICY "Managers manage doorstep bookings"
  ON public.doorstep_bookings FOR ALL TO authenticated
  USING (private.has_role(ARRAY['manager']::text[]))
  WITH CHECK (private.has_role(ARRAY['manager']::text[]));
CREATE POLICY "Managers manage expenses"
  ON public.expenses FOR ALL TO authenticated
  USING (private.has_role(ARRAY['manager']::text[]))
  WITH CHECK (private.has_role(ARRAY['manager']::text[]));
CREATE POLICY "Managers manage notifications"
  ON public.notifications FOR ALL TO authenticated
  USING (private.has_role(ARRAY['manager']::text[]))
  WITH CHECK (private.has_role(ARRAY['manager']::text[]));

CREATE POLICY "Sales view orders"
  ON public.orders FOR SELECT TO authenticated
  USING (private.has_role(ARRAY['sales']::text[]));
CREATE POLICY "Sales update order status"
  ON public.orders FOR UPDATE TO authenticated
  USING (private.has_role(ARRAY['sales']::text[]))
  WITH CHECK (private.has_role(ARRAY['sales']::text[]));
CREATE POLICY "Sales view order items"
  ON public.order_items FOR SELECT TO authenticated
  USING (
    private.has_role(ARRAY['sales']::text[])
    AND EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_id)
  );
CREATE POLICY "Sales view customers"
  ON public.customers FOR SELECT TO authenticated
  USING (private.has_role(ARRAY['sales']::text[]));
CREATE POLICY "Sales view payments"
  ON public.payments FOR SELECT TO authenticated
  USING (
    private.has_role(ARRAY['sales']::text[])
    AND EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_id)
  );

CREATE POLICY "Technicians view assigned repairs"
  ON public.repairs FOR SELECT TO authenticated
  USING (
    private.has_role(ARRAY['technician']::text[])
    AND assigned_to = (SELECT auth.uid())
  );
CREATE POLICY "Technicians update assigned repairs"
  ON public.repairs FOR UPDATE TO authenticated
  USING (
    private.has_role(ARRAY['technician']::text[])
    AND assigned_to = (SELECT auth.uid())
  )
  WITH CHECK (
    private.has_role(ARRAY['technician']::text[])
    AND assigned_to = (SELECT auth.uid())
  );
CREATE POLICY "Technicians view assigned repair updates"
  ON public.repair_updates FOR SELECT TO authenticated
  USING (
    private.has_role(ARRAY['technician']::text[])
    AND EXISTS (
      SELECT 1 FROM public.repairs r
      WHERE r.id = repair_id AND r.assigned_to = (SELECT auth.uid())
    )
  );
CREATE POLICY "Technicians add assigned repair updates"
  ON public.repair_updates FOR INSERT TO authenticated
  WITH CHECK (
    private.has_role(ARRAY['technician']::text[])
    AND updated_by = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.repairs r
      WHERE r.id = repair_id AND r.assigned_to = (SELECT auth.uid())
    )
  );
CREATE POLICY "Technicians view assigned bookings"
  ON public.doorstep_bookings FOR SELECT TO authenticated
  USING (
    private.has_role(ARRAY['technician']::text[])
    AND assigned_to = (SELECT auth.uid())
  );
CREATE POLICY "Technicians update assigned booking status"
  ON public.doorstep_bookings FOR UPDATE TO authenticated
  USING (
    private.has_role(ARRAY['technician']::text[])
    AND assigned_to = (SELECT auth.uid())
  )
  WITH CHECK (
    private.has_role(ARRAY['technician']::text[])
    AND assigned_to = (SELECT auth.uid())
  );

-- Prevent sales and technicians from changing protected totals or assignments directly.
CREATE OR REPLACE FUNCTION private.enforce_staff_column_limits()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF TG_TABLE_NAME = 'orders'
     AND private.has_role(ARRAY['sales']::text[])
     AND (
       NEW.order_number IS DISTINCT FROM OLD.order_number
       OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
       OR NEW.customer_name IS DISTINCT FROM OLD.customer_name
       OR NEW.customer_phone IS DISTINCT FROM OLD.customer_phone
       OR NEW.customer_email IS DISTINCT FROM OLD.customer_email
       OR NEW.delivery_method IS DISTINCT FROM OLD.delivery_method
       OR NEW.delivery_address IS DISTINCT FROM OLD.delivery_address
       OR NEW.subtotal IS DISTINCT FROM OLD.subtotal
       OR NEW.delivery_fee IS DISTINCT FROM OLD.delivery_fee
       OR NEW.total_amount IS DISTINCT FROM OLD.total_amount
     ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Sales staff may update status and notes only.';
  END IF;

  IF TG_TABLE_NAME = 'repairs'
     AND private.has_role(ARRAY['technician']::text[])
     AND (
       NEW.repair_number IS DISTINCT FROM OLD.repair_number
       OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
       OR NEW.customer_name IS DISTINCT FROM OLD.customer_name
       OR NEW.customer_phone IS DISTINCT FROM OLD.customer_phone
       OR NEW.estimated_cost IS DISTINCT FROM OLD.estimated_cost
       OR NEW.final_cost IS DISTINCT FROM OLD.final_cost
       OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to
       OR NEW.device_brand IS DISTINCT FROM OLD.device_brand
       OR NEW.device_model IS DISTINCT FROM OLD.device_model
       OR NEW.reported_problem IS DISTINCT FROM OLD.reported_problem
     ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Technicians may update repair status and diagnosis only.';
  END IF;

  IF TG_TABLE_NAME = 'doorstep_bookings'
     AND private.has_role(ARRAY['technician']::text[])
     AND (
       NEW.booking_number IS DISTINCT FROM OLD.booking_number
       OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
       OR NEW.customer_name IS DISTINCT FROM OLD.customer_name
       OR NEW.customer_phone IS DISTINCT FROM OLD.customer_phone
       OR NEW.service_fee IS DISTINCT FROM OLD.service_fee
       OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to
       OR NEW.appointment_date IS DISTINCT FROM OLD.appointment_date
       OR NEW.appointment_time IS DISTINCT FROM OLD.appointment_time
       OR NEW.physical_address IS DISTINCT FROM OLD.physical_address
     ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Technicians may update booking status only.';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.enforce_staff_column_limits() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS orders_enforce_staff_column_limits ON public.orders;
CREATE TRIGGER orders_enforce_staff_column_limits
  BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION private.enforce_staff_column_limits();

DROP TRIGGER IF EXISTS repairs_enforce_staff_column_limits ON public.repairs;
CREATE TRIGGER repairs_enforce_staff_column_limits
  BEFORE UPDATE ON public.repairs
  FOR EACH ROW EXECUTE FUNCTION private.enforce_staff_column_limits();

DROP TRIGGER IF EXISTS bookings_enforce_staff_column_limits ON public.doorstep_bookings;
CREATE TRIGGER bookings_enforce_staff_column_limits
  BEFORE UPDATE ON public.doorstep_bookings
  FOR EACH ROW EXECUTE FUNCTION private.enforce_staff_column_limits();

CREATE OR REPLACE FUNCTION public.owner_adjust_stock(
  p_product_id uuid,
  p_delta integer,
  p_reason text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  v_current integer;
  v_after integer;
  v_reason text := pg_catalog.left(pg_catalog.btrim(COALESCE(p_reason, '')), 500);
BEGIN
  IF NOT private.has_role(ARRAY['owner','manager']::text[]) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Owner or manager access is required.';
  END IF;
  IF p_product_id IS NULL OR p_delta IS NULL OR p_delta = 0 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Choose a product and a non-zero stock adjustment.';
  END IF;
  IF pg_catalog.abs(p_delta) > 100000 OR v_reason = '' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Enter a reason and a valid stock adjustment.';
  END IF;

  SELECT p.stock_quantity INTO v_current
  FROM public.products p
  WHERE p.id = p_product_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'Product was not found.';
  END IF;

  v_after := v_current + p_delta;
  IF v_after < 0 THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Stock cannot be negative.';
  END IF;

  UPDATE public.products
  SET stock_quantity = v_after, updated_at = pg_catalog.now()
  WHERE id = p_product_id;

  INSERT INTO public.stock_movements(product_id, movement_type, quantity, notes, performed_by)
  VALUES (
    p_product_id,
    CASE WHEN p_delta > 0 THEN 'stock_in' ELSE 'adjustment' END,
    pg_catalog.abs(p_delta),
    v_reason,
    (SELECT auth.uid())
  );

  RETURN v_after;
END;
$function$;

REVOKE ALL ON FUNCTION public.owner_adjust_stock(uuid, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_adjust_stock(uuid, integer, text) TO authenticated;

-- Index every existing FK reported by the database advisor, plus common admin filters.
CREATE INDEX IF NOT EXISTS audit_logs_user_id_idx ON public.audit_logs(user_id);
CREATE INDEX IF NOT EXISTS customer_addresses_customer_id_idx ON public.customer_addresses(customer_id);
CREATE INDEX IF NOT EXISTS doorstep_bookings_assigned_to_idx ON public.doorstep_bookings(assigned_to);
CREATE INDEX IF NOT EXISTS doorstep_bookings_customer_id_idx ON public.doorstep_bookings(customer_id);
CREATE INDEX IF NOT EXISTS doorstep_bookings_status_created_idx ON public.doorstep_bookings(status, created_at DESC);
CREATE INDEX IF NOT EXISTS doorstep_bookings_appointment_idx ON public.doorstep_bookings(appointment_date, status);
CREATE INDEX IF NOT EXISTS expenses_recorded_by_idx ON public.expenses(recorded_by);
CREATE INDEX IF NOT EXISTS expenses_date_idx ON public.expenses(expense_date DESC);
CREATE INDEX IF NOT EXISTS notifications_user_id_idx ON public.notifications(user_id);
CREATE INDEX IF NOT EXISTS notifications_created_at_idx ON public.notifications(created_at DESC);
CREATE INDEX IF NOT EXISTS order_items_order_id_idx ON public.order_items(order_id);
CREATE INDEX IF NOT EXISTS order_items_product_id_idx ON public.order_items(product_id);
CREATE INDEX IF NOT EXISTS orders_customer_id_idx ON public.orders(customer_id);
CREATE INDEX IF NOT EXISTS orders_status_created_idx ON public.orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS payments_order_id_idx ON public.payments(order_id);
CREATE INDEX IF NOT EXISTS product_images_product_id_idx ON public.product_images(product_id);
CREATE INDEX IF NOT EXISTS products_category_id_idx ON public.products(category_id);
CREATE INDEX IF NOT EXISTS products_active_created_idx ON public.products(is_active, created_at DESC);
CREATE INDEX IF NOT EXISTS repair_parts_product_id_idx ON public.repair_parts(product_id);
CREATE INDEX IF NOT EXISTS repair_parts_repair_id_idx ON public.repair_parts(repair_id);
CREATE INDEX IF NOT EXISTS repair_updates_repair_id_idx ON public.repair_updates(repair_id);
CREATE INDEX IF NOT EXISTS repair_updates_updated_by_idx ON public.repair_updates(updated_by);
CREATE INDEX IF NOT EXISTS repairs_assigned_to_idx ON public.repairs(assigned_to);
CREATE INDEX IF NOT EXISTS repairs_customer_id_idx ON public.repairs(customer_id);
CREATE INDEX IF NOT EXISTS repairs_status_created_idx ON public.repairs(status, created_at DESC);
CREATE INDEX IF NOT EXISTS stock_movements_performed_by_idx ON public.stock_movements(performed_by);
CREATE INDEX IF NOT EXISTS stock_movements_product_id_idx ON public.stock_movements(product_id);
CREATE INDEX IF NOT EXISTS order_status_history_order_created_idx ON public.order_status_history(order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS doorstep_booking_updates_booking_created_idx ON public.doorstep_booking_updates(booking_id, created_at DESC);

-- Managers may manage business data but not owner settings or role assignments.
-- Sales can work on orders without changing their money/customer snapshots.
-- Technicians can only progress work assigned to their own profile.

-- The settings policy is intentionally limited to storefront-safe values.
ALTER POLICY "Public can read approved storefront settings"
  ON public.business_settings
  USING (setting_key = ANY (ARRAY[
    'business_name','call_number','whatsapp_number','contact_email','business_address',
    'currency','delivery_fee','doorstep_service_fee','business_logo_url',
    'theme_primary_color','theme_accent_color','homepage_banner'
  ]::text[]));

INSERT INTO public.business_settings(setting_key, setting_value, description)
VALUES
  ('business_name', to_jsonb('MJ Phones and Accessories'::text), 'Public storefront name'),
  ('whatsapp_number', to_jsonb('0735050020'::text), 'Public business WhatsApp number'),
  ('call_number', to_jsonb('0792905740'::text), 'Public business call number'),
  ('currency', to_jsonb('KSh'::text), 'Store currency label'),
  ('delivery_fee', '0'::jsonb, 'Default delivery fee'),
  ('doorstep_service_fee', '0'::jsonb, 'Default doorstep service fee'),
  ('theme_primary_color', to_jsonb('#155eef'::text), 'Primary storefront color'),
  ('theme_accent_color', to_jsonb('#35c5df'::text), 'Accent storefront color')
ON CONFLICT (setting_key) DO NOTHING;

-- Product images bucket already exists. These additional policies allow managers
-- to upload/edit product images without exposing storage write access publicly.
ALTER POLICY "Owner uploads product images"
  ON storage.objects
  WITH CHECK (bucket_id = 'product-images' AND (
    private.is_owner() OR private.has_role(ARRAY['manager']::text[])
  ));
ALTER POLICY "Owner updates product images"
  ON storage.objects
  USING (bucket_id = 'product-images' AND (
    private.is_owner() OR private.has_role(ARRAY['manager']::text[])
  ))
  WITH CHECK (bucket_id = 'product-images' AND (
    private.is_owner() OR private.has_role(ARRAY['manager']::text[])
  ));
ALTER POLICY "Owner deletes product images"
  ON storage.objects
  USING (bucket_id = 'product-images' AND (
    private.is_owner() OR private.has_role(ARRAY['manager']::text[])
  ));

-- Enable RLS-aware live updates for the customer and admin workflows.
DO $realtime$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'orders','order_items','order_status_history','products',
    'repairs','repair_updates','doorstep_bookings',
    'doorstep_booking_updates','notifications','business_settings'
  ]
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = table_name
    ) THEN
      EXECUTE pg_catalog.format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', table_name);
    END IF;
  END LOOP;
END;
$realtime$;
-- RLS policies do not replace PostgreSQL table privileges. The existing products
-- table had no SELECT/INSERT/UPDATE/DELETE grants for authenticated users, which
-- caused the admin catalogue to fail before its Add Product action could render.
GRANT SELECT ON public.products, public.categories, public.product_images, public.business_settings TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.products TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.product_images TO authenticated;
GRANT SELECT ON public.order_status_history, public.doorstep_booking_updates TO authenticated;
GRANT UPDATE ON public.profiles TO authenticated;

-- Keep private customer/business records inaccessible to anonymous API clients.
REVOKE ALL ON public.profiles, public.customers, public.customer_addresses,
  public.orders, public.order_items, public.payments, public.repairs, public.repair_updates,
  public.repair_parts, public.doorstep_bookings, public.stock_movements, public.expenses,
  public.notifications, public.audit_logs, public.order_status_history,
  public.doorstep_booking_updates
FROM anon;