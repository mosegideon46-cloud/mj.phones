import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

function reply(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return reply({ error: "Use POST to submit a service request." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) return reply({ error: "Service intake is not configured on the server." }, 503);

  let body: any;
  try {
    const raw = await request.text();
    if (raw.length > 64000) return reply({ error: "The service request is too large." }, 413);
    body = JSON.parse(raw);
  } catch {
    return reply({ error: "Send a valid service request." }, 400);
  }

  if (!body || typeof body !== "object" || !["repair", "doorstep"].includes(body.kind) || !body.fields || typeof body.fields !== "object") {
    return reply({ error: "Choose a repair or doorstep request and include its details." }, 400);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  let userId: string | null = null;
  const token = request.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1] || "";
  if (token.startsWith("eyJ")) {
    const { data } = await admin.auth.getUser(token);
    userId = data.user?.id || null;
  }

  const { data, error } = await admin.rpc("website_submit_service_request", {
    p_kind: body.kind,
    p_fields: body.fields,
    p_user_id: userId,
  });
  if (error) {
    const status = error.code === "22023" ? 400 : 500;
    return reply({ error: status === 400 ? error.message : "We could not save this request. Please try again or contact MJ Phones." }, status);
  }
  return reply({ request: data });
});
