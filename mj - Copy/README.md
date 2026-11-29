# MJ Phones and Accessories

A vanilla HTML/CSS/JavaScript storefront connected to the existing Supabase project **mh phones** (`jbynyzuxqbyohlkglyos`). The project URL and browser publishable key are in `js/config.js`. Never put a service-role key in this folder.

## Live website flows

- The customer catalogue reads active products and categories from Supabase. New product and category changes stream to open storefront tabs through Supabase Realtime.
- The owner and manager product form saves products, photos, prices, and opening stock. Later stock adjustments are recorded through `owner_adjust_stock` and `stock_movements`.
- Checkout calls the deployed `submit-order` Edge Function. Supabase validates the product IDs, calculates current prices and totals, saves the order and items, and reserves stock before returning the saved order to the customer.
- Repair and doorstep forms call the deployed `submit-service-request` Edge Function and save requests to their matching tables. The owner dashboard refreshes order, repair, and doorstep queues in real time while it is open.
- Customers receive a WhatsApp message with the saved order or service details and must tap **Send** to notify the business. `track-request` looks up requests using the reference and submitted phone number.
- Staff use the same Supabase sign-in flow. Confirmed profile roles control which dashboard sections and database actions they can use.

## Supabase files

- Incremental database migrations are in `supabase/migrations/` and are recorded in the connected project.
- Edge Function source is in `supabase/functions/`; deployment configuration is in `supabase/config.toml`.
- Storage bucket `product-images` is public for reading product photos and restricted for uploads to approved staff roles.

The project currently has no products, orders, or doorstep bookings. The first published product must be added from **Staff dashboard → Products & prices → Add product**. An empty catalogue and queue will therefore display their empty states until records are submitted.

## Run locally

Serve this folder over HTTP; ES modules do not work reliably from `file://`. For example:

```powershell
python -m http.server 8000
```

Then open `http://localhost:8000`.

## Structure

- Storefront: root HTML pages for home, shop, product, cart, checkout, repairs, doorstep, contact, and tracking
- Customer pages: `customer/`
- Admin pages: `admin/`
- Styles: `css/style.css`
- JavaScript modules: `js/`, including shared `utils.js`
