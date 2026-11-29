# Supabase request intake

This project has two public Edge Function endpoints because customers can check out as guests. The functions do not accept a customer ID from the browser. When a valid signed-in Supabase access token is present, each function verifies it and passes only that verified user ID to the database.

The database migration creates atomic order, repair, and doorstep inserts. It reads each order price from the current active Supabase product, calculates item subtotal, configured delivery fee, and grand total, then stores a snapshot in orders and order_items. New order submissions do not reduce stock because checkout does not collect payment; staff should confirm stock and fulfillment in the owner dashboard.

The migration also adds a restricted public SELECT policy for approved storefront settings (business name, public phone numbers, email, address, currency, and service fees). It leaves the existing owner-only write policy in place.

## Deploy to project jbynyzuxqbyohlkglyos

Open PowerShell in this project folder after installing the Supabase CLI:

    supabase login
    supabase link --project-ref jbynyzuxqbyohlkglyos
    supabase db push
    supabase functions deploy submit-order
    supabase functions deploy submit-service-request

The current Supabase project has no recorded migrations and no deployed Edge Functions. The migration and function source in this folder are ready to deploy.

The service role key must stay in Supabase Edge Function secrets. Never place it in js/config.js or any browser file. Supabase provides the project URL and legacy server role key to Edge Functions by default. The config.toml disables gateway JWT validation so the current sb_publishable key works; each function still verifies a real customer access token before associating an order with a customer account.

## WhatsApp notification behavior

After the database saves an order, the customer is sent to a WhatsApp message addressed to the business. It includes the order reference, selected items, unit prices, line totals, subtotal, delivery fee, grand total, delivery method, and customer details. The customer reviews it and taps Send. That Send action delivers the WhatsApp notification to the business. A prefilled link cannot send messages automatically.

If the customer does not send the message, the order is still recorded in Supabase and appears in the admin dashboard. For automatic server-to-WhatsApp alerts without a customer Send action, connect the official WhatsApp Business Cloud API and store its credentials only as Edge Function secrets.
