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

function normalisePhone(value: unknown): string | null {
  let digits = String(value ?? "").replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0") && digits.length === 10) digits = `254${digits.slice(1)}`;
  else if ((digits.startsWith("7") || digits.startsWith("1")) && digits.length === 9) digits = `254${digits}`;
  return /^254[17]\d{8}$/.test(digits) ? digits : null;
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return reply({ error: "Use POST to track a request." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) return reply({ error: "Request tracking is not configured on the server." }, 503);

  let body: any;
  try {
    const raw = await request.text();
    if (raw.length > 8000) return reply({ error: "The tracking request is too large." }, 413);
    body = JSON.parse(raw);
  } catch {
    return reply({ error: "Send a valid tracking request." }, 400);
  }

  const reference = String(body?.reference ?? "").trim().toUpperCase();
  const phone = normalisePhone(body?.phone);
  if (!/^MJ-[A-Z0-9-]{4,48}$/.test(reference) || !phone) {
    return reply({ error: "Enter a valid request reference and the phone number used when submitting." }, 400);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  try {
    const orderResult = await admin.from("orders")
      .select("id,order_number,customer_phone,status,total_amount,created_at,order_items(product_name,quantity,unit_price,line_total)")
      .eq("order_number", reference)
      .maybeSingle();
    if (orderResult.error) throw orderResult.error;
    if (orderResult.data && normalisePhone(orderResult.data.customer_phone) === phone) {
      const row = orderResult.data;
      return reply({ request: {
        type: "order", reference: row.order_number, status: row.status, created_at: row.created_at,
        total_amount: row.total_amount, items: row.order_items || [],
      } });
    }

    const repairResult = await admin.from("repairs")
      .select("id,repair_number,customer_phone,status,device_brand,device_model,created_at")
      .eq("repair_number", reference)
      .maybeSingle();
    if (repairResult.error) throw repairResult.error;
    if (repairResult.data && normalisePhone(repairResult.data.customer_phone) === phone) {
      const row = repairResult.data;
      const updates = await admin.from("repair_updates")
        .select("status,update_message,created_at")
        .eq("repair_id", row.id)
        .eq("is_customer_visible", true)
        .order("created_at", { ascending: false })
        .limit(20);
      if (updates.error) throw updates.error;
      return reply({ request: {
        type: "repair", reference: row.repair_number, status: row.status, created_at: row.created_at,
        device: [row.device_brand, row.device_model].filter(Boolean).join(" "), updates: updates.data || [],
      } });
    }

    const bookingResult = await admin.from("doorstep_bookings")
      .select("id,booking_number,customer_phone,status,device_brand,device_model,appointment_date,appointment_time,service_fee,created_at")
      .eq("booking_number", reference)
      .maybeSingle();
    if (bookingResult.error) throw bookingResult.error;
    if (bookingResult.data && normalisePhone(bookingResult.data.customer_phone) === phone) {
      const row = bookingResult.data;
      const updates = await admin.from("doorstep_booking_updates")
        .select("to_status,update_message,created_at")
        .eq("booking_id", row.id)
        .eq("is_customer_visible", true)
        .order("created_at", { ascending: false })
        .limit(20);
      if (updates.error) throw updates.error;
      return reply({ request: {
        type: "doorstep", reference: row.booking_number, status: row.status, created_at: row.created_at,
        device: [row.device_brand, row.device_model].filter(Boolean).join(" "),
        appointment_date: row.appointment_date, appointment_time: row.appointment_time, service_fee: row.service_fee,
        updates: updates.data || [],
      } });
    }

    return reply({ error: "No matching request was found. Check the reference and phone number, then try again." }, 404);
  } catch (error) {
    console.error("Request tracking query failed", error);
    return reply({ error: "We could not look up that request right now. Please try again." }, 500);
  }
});
