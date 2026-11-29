-- Website order, repair and doorstep intake.
-- These functions are callable only by service_role from trusted Edge Functions.
-- No existing RLS policies are changed.

CREATE OR REPLACE FUNCTION public.website_submit_order(
  p_customer jsonb,
  p_items jsonb,
  p_user_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_name text;
  v_phone text;
  v_email text;
  v_delivery_method text;
  v_delivery_address text;
  v_notes text;
  v_customer_id uuid;
  v_order public.orders%ROWTYPE;
  v_order_number text;
  v_subtotal numeric := 0;
  v_delivery_fee numeric := 0;
  v_total numeric := 0;
  v_item jsonb;
  v_product public.products%ROWTYPE;
  v_product_id uuid;
  v_seen_products uuid[] := ARRAY[]::uuid[];
  v_quantity integer;
  v_unit_price numeric;
  v_line_total numeric;
  v_lines jsonb := '[]'::jsonb;
  v_saved_items jsonb := '[]'::jsonb;
  v_line jsonb;
  v_line_id uuid;
  v_setting text;
BEGIN
  IF pg_catalog.jsonb_typeof(p_customer) <> 'object' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Customer details are required.';
  END IF;
  IF pg_catalog.jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Choose between 1 and 30 products.';
  END IF;
  IF pg_catalog.jsonb_array_length(p_items) < 1 OR pg_catalog.jsonb_array_length(p_items) > 30 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Choose between 1 and 30 products.';
  END IF;

  v_name := pg_catalog.left(pg_catalog.btrim(p_customer->>'name'), 150);
  v_phone := pg_catalog.left(pg_catalog.btrim(p_customer->>'phone'), 40);
  v_email := NULLIF(pg_catalog.left(pg_catalog.btrim(p_customer->>'email'), 320), '');
  v_delivery_method := pg_catalog.lower(pg_catalog.btrim(p_customer->>'delivery_method'));
  v_delivery_address := NULLIF(pg_catalog.left(pg_catalog.btrim(p_customer->>'delivery_address'), 500), '');
  v_notes := NULLIF(pg_catalog.left(pg_catalog.btrim(p_customer->>'notes'), 2000), '');

  IF COALESCE(v_name, '') = '' OR COALESCE(v_phone, '') = '' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Enter your name and phone number.';
  END IF;
  IF pg_catalog.length(pg_catalog.regexp_replace(v_phone, '[^0-9]', '', 'g')) < 9
     OR pg_catalog.length(pg_catalog.regexp_replace(v_phone, '[^0-9]', '', 'g')) > 15 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Enter a valid phone number.';
  END IF;
  IF COALESCE(v_delivery_method, '') NOT IN ('delivery', 'pickup') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Choose delivery or store pickup.';
  END IF;
  IF v_delivery_method = 'delivery' AND v_delivery_address IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Enter a delivery address or landmark.';
  END IF;

  IF p_user_id IS NOT NULL THEN
    INSERT INTO public.customers (user_id, full_name, phone, email, updated_at)
    VALUES (p_user_id, v_name, v_phone, v_email, pg_catalog.now())
    ON CONFLICT (user_id) DO UPDATE
      SET full_name = EXCLUDED.full_name,
          phone = EXCLUDED.phone,
          email = COALESCE(EXCLUDED.email, public.customers.email),
          updated_at = pg_catalog.now()
    RETURNING id INTO v_customer_id;
  ELSE
    INSERT INTO public.customers (full_name, phone, email, updated_at)
    VALUES (v_name, v_phone, v_email, pg_catalog.now())
    RETURNING id INTO v_customer_id;
  END IF;

  -- Validate UUIDs before casting, then lock selected products in a stable order.
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.jsonb_array_elements(p_items) AS entry(value)
    WHERE pg_catalog.jsonb_typeof(entry.value) <> 'object'
       OR COALESCE(entry.value->>'product_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'One of the selected products is invalid.';
  END IF;
  PERFORM p.id
  FROM public.products AS p
  JOIN pg_catalog.jsonb_array_elements(p_items) AS entry(value)
    ON p.id = (entry.value->>'product_id')::uuid
  ORDER BY p.id
  FOR UPDATE;

  FOR v_item IN
    SELECT entry.value
    FROM pg_catalog.jsonb_array_elements(p_items) AS entry(value)
    ORDER BY entry.value->>'product_id'
  LOOP
    IF pg_catalog.jsonb_typeof(v_item) <> 'object'
       OR COALESCE(v_item->>'product_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR COALESCE(v_item->>'quantity', '') !~ '^[1-9][0-9]{0,2}$' THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'One of the selected products is invalid.';
    END IF;
    v_product_id := (v_item->>'product_id')::uuid;
    IF v_product_id = ANY(v_seen_products) THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'A product can only appear once in the order.';
    END IF;
    v_seen_products := pg_catalog.array_append(v_seen_products, v_product_id);
    v_quantity := (v_item->>'quantity')::integer;
    IF v_quantity > 99 THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'A product quantity cannot exceed 99.';
    END IF;

    SELECT p.* INTO v_product
    FROM public.products AS p
    WHERE p.id = v_product_id
    FOR UPDATE;
    IF NOT FOUND OR v_product.is_active IS DISTINCT FROM true THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'A selected product is no longer available.';
    END IF;
    IF v_product.stock_quantity < v_quantity THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'There is not enough stock for ' || v_product.name || '.';
    END IF;

    v_unit_price := pg_catalog.round(v_product.selling_price, 2);
    v_line_total := pg_catalog.round(v_unit_price * v_quantity, 2);
    v_subtotal := v_subtotal + v_line_total;
    v_lines := v_lines || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'product_id', v_product.id,
      'product_name', v_product.name,
      'product_brand', v_product.brand,
      'product_model', v_product.model,
      'quantity', v_quantity,
      'unit_price', v_unit_price,
      'line_total', v_line_total
    ));
  END LOOP;

  SELECT pg_catalog.btrim(setting_value::text, '"')
  INTO v_setting
  FROM public.business_settings
  WHERE setting_key = 'delivery_fee'
  LIMIT 1;
  IF COALESCE(v_setting, '') ~ '^[0-9]+([.][0-9]{1,2})?$' THEN
    v_delivery_fee := v_setting::numeric;
  END IF;
  IF v_delivery_method = 'pickup' THEN
    v_delivery_fee := 0;
  END IF;
  v_subtotal := pg_catalog.round(v_subtotal, 2);
  v_delivery_fee := pg_catalog.round(v_delivery_fee, 2);
  v_total := pg_catalog.round(v_subtotal + v_delivery_fee, 2);

  v_order_number := 'MJ-' || pg_catalog.to_char(pg_catalog.now(), 'YYYYMMDD') || '-' ||
                    pg_catalog.upper(pg_catalog.substr(pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 8));
  INSERT INTO public.orders (
    order_number, customer_id, customer_name, customer_phone, customer_email,
    delivery_method, delivery_address, subtotal, delivery_fee, total_amount, status, notes
  )
  VALUES (
    v_order_number, v_customer_id, v_name, v_phone, v_email,
    v_delivery_method, v_delivery_address, v_subtotal, v_delivery_fee, v_total, 'pending', v_notes
  )
  RETURNING * INTO v_order;

  FOR v_line IN SELECT entry.value FROM pg_catalog.jsonb_array_elements(v_lines) AS entry(value)
  LOOP
    INSERT INTO public.order_items (
      order_id, product_id, product_name, product_brand, product_model, quantity, unit_price, line_total
    )
    VALUES (
      v_order.id, (v_line->>'product_id')::uuid, v_line->>'product_name',
      v_line->>'product_brand', v_line->>'product_model',
      (v_line->>'quantity')::integer, (v_line->>'unit_price')::numeric, (v_line->>'line_total')::numeric
    )
    RETURNING id INTO v_line_id;
    v_saved_items := v_saved_items || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'id', v_line_id,
      'product_id', v_line->>'product_id',
      'product_name', v_line->>'product_name',
      'product_brand', v_line->>'product_brand',
      'product_model', v_line->>'product_model',
      'quantity', (v_line->>'quantity')::integer,
      'unit_price', (v_line->>'unit_price')::numeric,
      'line_total', (v_line->>'line_total')::numeric
    ));
  END LOOP;

  -- The product rows remain locked until this function commits. Reserving stock
  -- here keeps order creation, line snapshots, and inventory movement atomic.
  FOR v_line IN SELECT entry.value FROM pg_catalog.jsonb_array_elements(v_saved_items) AS entry(value)
  LOOP
    UPDATE public.products
    SET stock_quantity = stock_quantity - (v_line->>'quantity')::integer,
        updated_at = pg_catalog.now()
    WHERE id = (v_line->>'product_id')::uuid
      AND stock_quantity >= (v_line->>'quantity')::integer;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Stock changed while saving the order. Please review your cart.';
    END IF;
    INSERT INTO public.stock_movements (product_id, movement_type, quantity, notes, performed_by)
    VALUES (
      (v_line->>'product_id')::uuid,
      'sale',
      (v_line->>'quantity')::integer,
      'Reserved for online order ' || v_order_number,
      NULL
    );
  END LOOP;

  RETURN pg_catalog.jsonb_build_object(
    'id', v_order.id,
    'order_number', v_order.order_number,
    'customer_id', v_order.customer_id,
    'customer_name', v_order.customer_name,
    'customer_phone', v_order.customer_phone,
    'customer_email', v_order.customer_email,
    'delivery_method', v_order.delivery_method,
    'delivery_address', v_order.delivery_address,
    'subtotal', v_order.subtotal,
    'delivery_fee', v_order.delivery_fee,
    'total_amount', v_order.total_amount,
    'status', v_order.status,
    'notes', v_order.notes,
    'created_at', v_order.created_at,
    'items', v_saved_items
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.website_submit_service_request(
  p_kind text,
  p_fields jsonb,
  p_user_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_kind text := pg_catalog.lower(pg_catalog.btrim(p_kind));
  v_name text;
  v_phone text;
  v_email text;
  v_customer_id uuid;
  v_ref text;
  v_row_id uuid;
  v_status text;
  v_created_at timestamptz;
  v_setting text;
  v_fee numeric := 0;
  v_device_type text;
  v_brand text;
  v_model text;
  v_problem text;
  v_condition text;
  v_county text;
  v_town text;
  v_area text;
  v_address text;
  v_directions text;
  v_appointment_date date;
  v_appointment_time time;
  v_notes text;
BEGIN
  IF v_kind NOT IN ('repair', 'doorstep') OR pg_catalog.jsonb_typeof(p_fields) <> 'object' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Choose a valid service request.';
  END IF;

  v_name := pg_catalog.left(pg_catalog.btrim(p_fields->>'customer_name'), 150);
  v_phone := pg_catalog.left(pg_catalog.btrim(p_fields->>'customer_phone'), 40);
  v_email := NULLIF(pg_catalog.left(pg_catalog.btrim(p_fields->>'customer_email'), 320), '');
  IF COALESCE(v_name, '') = '' OR COALESCE(v_phone, '') = '' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Enter your name and phone number.';
  END IF;
  IF pg_catalog.length(pg_catalog.regexp_replace(v_phone, '[^0-9]', '', 'g')) < 9
     OR pg_catalog.length(pg_catalog.regexp_replace(v_phone, '[^0-9]', '', 'g')) > 15 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Enter a valid phone number.';
  END IF;

  IF p_user_id IS NOT NULL THEN
    INSERT INTO public.customers (user_id, full_name, phone, email, updated_at)
    VALUES (p_user_id, v_name, v_phone, v_email, pg_catalog.now())
    ON CONFLICT (user_id) DO UPDATE
      SET full_name = EXCLUDED.full_name,
          phone = EXCLUDED.phone,
          email = COALESCE(EXCLUDED.email, public.customers.email),
          updated_at = pg_catalog.now()
    RETURNING id INTO v_customer_id;
  ELSE
    INSERT INTO public.customers (full_name, phone, email, updated_at)
    VALUES (v_name, v_phone, v_email, pg_catalog.now())
    RETURNING id INTO v_customer_id;
  END IF;

  IF v_kind = 'repair' THEN
    v_device_type := COALESCE(NULLIF(pg_catalog.lower(pg_catalog.btrim(p_fields->>'device_type')), ''), 'smartphone');
    v_device_type := CASE v_device_type
      WHEN 'phone' THEN 'smartphone'
      WHEN 'smartphone' THEN 'smartphone'
      WHEN 'tablet' THEN 'tablet'
      WHEN 'laptop' THEN 'laptop'
      ELSE 'other'
    END;
    v_brand := pg_catalog.left(pg_catalog.btrim(p_fields->>'device_brand'), 100);
    v_model := COALESCE(NULLIF(pg_catalog.left(pg_catalog.btrim(p_fields->>'device_model'), 100), ''), 'Not specified');
    v_problem := pg_catalog.left(pg_catalog.btrim(p_fields->>'reported_problem'), 2000);
    v_condition := NULLIF(pg_catalog.left(pg_catalog.btrim(p_fields->>'device_condition'), 500), '');
    IF COALESCE(v_brand, '') = '' OR COALESCE(v_problem, '') = '' THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Enter the device brand and describe the repair issue.';
    END IF;

    v_ref := 'MJ-R-' || pg_catalog.to_char(pg_catalog.now(), 'YYYYMMDD') || '-' ||
             pg_catalog.upper(pg_catalog.substr(pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 8));
    INSERT INTO public.repairs (
      repair_number, customer_id, customer_name, customer_phone, device_type,
      device_brand, device_model, device_serial_number, reported_problem, device_condition, status
    )
    VALUES (
      v_ref, v_customer_id, v_name, v_phone, v_device_type,
      v_brand, v_model, NULLIF(pg_catalog.left(pg_catalog.btrim(p_fields->>'device_serial_number'), 120), ''),
      v_problem, v_condition, 'received'
    )
    RETURNING id, status, created_at INTO v_row_id, v_status, v_created_at;

    RETURN pg_catalog.jsonb_build_object(
      'id', v_row_id, 'kind', v_kind, 'repair_number', v_ref,
      'customer_name', v_name, 'customer_phone', v_phone, 'customer_email', v_email,
      'device_type', v_device_type, 'device_brand', v_brand, 'device_model', v_model,
      'reported_problem', v_problem, 'device_condition', v_condition,
      'status', v_status, 'created_at', v_created_at
    );
  END IF;

  v_brand := pg_catalog.left(pg_catalog.btrim(p_fields->>'device_brand'), 100);
  v_model := pg_catalog.left(pg_catalog.btrim(p_fields->>'device_model'), 100);
  v_problem := pg_catalog.left(pg_catalog.btrim(p_fields->>'reported_problem'), 2000);
  v_county := pg_catalog.left(pg_catalog.btrim(p_fields->>'county'), 120);
  v_town := pg_catalog.left(pg_catalog.btrim(p_fields->>'town'), 120);
  v_area := pg_catalog.left(pg_catalog.btrim(p_fields->>'area'), 160);
  v_address := pg_catalog.left(pg_catalog.btrim(p_fields->>'physical_address'), 500);
  v_directions := NULLIF(pg_catalog.left(pg_catalog.btrim(p_fields->>'directions'), 1000), '');
  v_notes := NULLIF(pg_catalog.left(pg_catalog.btrim(p_fields->>'customer_notes'), 2000), '');
  IF COALESCE(v_brand, '') = '' OR COALESCE(v_model, '') = ''
     OR COALESCE(v_problem, '') = '' OR COALESCE(v_county, '') = ''
     OR COALESCE(v_town, '') = '' OR COALESCE(v_area, '') = ''
     OR COALESCE(v_address, '') = '' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Complete the device, issue and doorstep location details.';
  END IF;
  IF COALESCE(p_fields->>'appointment_date', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     OR COALESCE(p_fields->>'appointment_time', '') !~ '^[0-9]{2}:[0-9]{2}(:[0-9]{2})?$' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Choose a preferred appointment date and time.';
  END IF;
  BEGIN
    v_appointment_date := (p_fields->>'appointment_date')::date;
    v_appointment_time := (p_fields->>'appointment_time')::time;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Choose a valid appointment date and time.';
  END;

  SELECT pg_catalog.btrim(setting_value::text, '"')
  INTO v_setting
  FROM public.business_settings
  WHERE setting_key = 'doorstep_service_fee'
  LIMIT 1;
  IF COALESCE(v_setting, '') ~ '^[0-9]+([.][0-9]{1,2})?$' THEN
    v_fee := v_setting::numeric;
  END IF;

  v_ref := 'MJ-B-' || pg_catalog.to_char(pg_catalog.now(), 'YYYYMMDD') || '-' ||
           pg_catalog.upper(pg_catalog.substr(pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 8));
  INSERT INTO public.doorstep_bookings (
    booking_number, customer_id, customer_name, customer_phone, device_brand, device_model,
    reported_problem, county, town, area, physical_address, directions,
    appointment_date, appointment_time, service_fee, customer_notes, status
  )
  VALUES (
    v_ref, v_customer_id, v_name, v_phone, v_brand, v_model,
    v_problem, v_county, v_town, v_area, v_address, v_directions,
    v_appointment_date, v_appointment_time, v_fee, v_notes, 'pending'
  )
  RETURNING id, status, created_at INTO v_row_id, v_status, v_created_at;

  RETURN pg_catalog.jsonb_build_object(
    'id', v_row_id, 'kind', v_kind, 'booking_number', v_ref,
    'customer_name', v_name, 'customer_phone', v_phone, 'customer_email', v_email,
    'device_brand', v_brand, 'device_model', v_model, 'reported_problem', v_problem,
    'county', v_county, 'town', v_town, 'area', v_area, 'physical_address', v_address,
    'directions', v_directions, 'appointment_date', v_appointment_date,
    'appointment_time', v_appointment_time, 'service_fee', v_fee,
    'customer_notes', v_notes, 'status', v_status, 'created_at', v_created_at
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.website_submit_order(jsonb, jsonb, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.website_submit_service_request(text, jsonb, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.website_submit_order(jsonb, jsonb, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.website_submit_service_request(text, jsonb, uuid) TO service_role;

-- Allow visitors to read only non-secret storefront settings. Owner-only writes stay unchanged.
DO $policy$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'business_settings'
      AND policyname = 'Public can read approved storefront settings'
  ) THEN
    CREATE POLICY "Public can read approved storefront settings"
    ON public.business_settings
    FOR SELECT
    TO anon, authenticated
    USING (setting_key IN (
      'business_name',
      'call_number',
      'whatsapp_number',
      'contact_email',
      'business_address',
      'currency',
      'delivery_fee',
      'doorstep_service_fee',
      'business_logo_url',
      'theme_primary_color',
      'theme_accent_color',
      'homepage_banner'
    ));
  END IF;
END;
$policy$;
