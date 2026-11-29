import { getSupabase, requireAdmin, currentUser, signOut } from './supabase.js';

export { requireAdmin, currentUser, signOut };
export async function signIn(email, password) { const client = await getSupabase(); if (!client) return { error: new Error('Supabase is not configured.') }; return client.auth.signInWithPassword({ email, password }); }
export async function registerCustomer(email, password, fullName) { const client = await getSupabase(); if (!client) return { error: new Error('Supabase is not configured.') }; return client.auth.signUp({ email, password, options: { data: { full_name: fullName } } }); }
export async function requestPasswordReset(email, redirectTo = `${location.origin}/customer/login.html`) { const client = await getSupabase(); if (!client) return { error: new Error('Supabase is not configured.') }; return client.auth.resetPasswordForEmail(email, { redirectTo }); }
