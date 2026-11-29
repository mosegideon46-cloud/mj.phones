-- Allow storefront visitors to read only non-secret business settings.
-- Existing owner-only write policies remain responsible for updates.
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
      'doorstep_service_fee'
    ));
  END IF;
END;
$policy$;
