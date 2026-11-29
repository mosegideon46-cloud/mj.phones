-- Owner-only directory for assigning roles to registered staff accounts.
CREATE OR REPLACE FUNCTION public.owner_list_accounts()
RETURNS TABLE(profile_id uuid, full_name text, email text, role text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT p.id, p.full_name, u.email::text, p.role::text
  FROM public.profiles p
  JOIN auth.users u ON u.id = p.id
  WHERE private.is_owner()
  ORDER BY p.full_name NULLS LAST, u.email;
$function$;

REVOKE ALL ON FUNCTION public.owner_list_accounts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_list_accounts() TO authenticated;

-- Public visitors only need to read approved settings keys; block unused writes.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON TABLE public.business_settings FROM anon;
GRANT SELECT ON TABLE public.business_settings TO anon, authenticated;
