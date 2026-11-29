import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

let clientPromise;

export function hasSupabaseConfig() {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
}

export function getSupabase() {
  if (!hasSupabaseConfig()) return Promise.resolve(null);
  if (!clientPromise) {
    clientPromise = import('https://esm.sh/@supabase/supabase-js@2')
      .then(({ createClient }) => createClient(SUPABASE_URL, SUPABASE_ANON_KEY))
      .catch(error => {
        console.error('Supabase client failed to load', error);
        return null;
      });
  }
  return clientPromise;
}

export async function currentUser() {
  const client = await getSupabase();
  if (!client) return null;
  const { data, error } = await client.auth.getUser();
  return error ? null : data.user;
}

export async function signOut() {
  const client = await getSupabase();
  if (client) await client.auth.signOut();
}

// Auth is shared by customers and staff. Staff authorization depends on the existing
// profiles.role value and the matching Supabase RLS policies.
export async function requireAdmin() {
  const client = await getSupabase();
  if (!client) return { ok: false, reason: 'not_configured' };
  const { data: { user }, error: authError } = await client.auth.getUser();
  if (authError || !user) return { ok: false, reason: 'signed_out' };

  const { data: profile, error } = await client.from('profiles')
    .select('role')
    .eq('id', user.id)
    .single();
  if (error || !profile?.role) return { ok: false, reason: 'role_unavailable', user, client };

  const role = String(profile.role).toLowerCase();
  if (!user.email_confirmed_at) return { ok: false, reason: 'email_not_confirmed', role, user, client };
  if (!['owner', 'manager', 'sales', 'technician'].includes(role)) {
    return { ok: false, reason: 'not_admin', role, user, client };
  }
  return { ok: true, role, user, client };
}

