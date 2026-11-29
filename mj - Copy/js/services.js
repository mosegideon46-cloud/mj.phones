import { getSupabase } from './supabase.js';
import { readStore, writeStore, makeReference } from './utils.js';
import { ORDER_SUBMIT_FUNCTION, SERVICE_REQUEST_FUNCTION, TRACK_REQUEST_FUNCTION } from './config.js';

async function invokeErrorMessage(error, data, fallback) {
  if (data?.error) return data.error;
  if (error?.context && typeof error.context.json === 'function') {
    try {
      const body = await error.context.json();
      if (body?.error) return body.error;
    } catch { /* The response may already have been read. */ }
  }
  return error?.message || fallback;
}

export async function saveServiceRequest(kind, fields) {
  const draft = { id: makeReference(kind === 'repair' ? 'MJ-R' : 'MJ-B'), status: 'Not sent', created_at: new Date().toISOString(), ...fields };
  const local = readStore('mj:v2:requests', []);
  local.unshift({ ...draft, kind, delivered: false });
  writeStore('mj:v2:requests', local);

  const client = await getSupabase();
  if (!client || !SERVICE_REQUEST_FUNCTION) {
    return { ...draft, kind, delivered: false, error: 'Online service intake is not connected yet.' };
  }

  let data;
  let error;
  try {
    ({ data, error } = await client.functions.invoke(SERVICE_REQUEST_FUNCTION, {
      body: { kind, fields }
    }));
  } catch (caught) {
    return { ...draft, kind, delivered: false, error: caught?.message || 'The service request could not be sent.' };
  }

  const request = data?.request;
  const reference = request?.repair_number || request?.booking_number || request?.id;
  if (error || !request || !reference) {
    const message = await invokeErrorMessage(error, data, 'The service request was not saved.');
    console.error('Trusted service request failed:', message);
    return { ...draft, kind, delivered: false, error: message };
  }

  const saved = { ...draft, ...request, id: reference, delivered: true };
  const updated = readStore('mj:v2:requests', []);
  const at = updated.findIndex(item => item.id === draft.id);
  if (at >= 0) updated[at] = { ...saved, kind };
  writeStore('mj:v2:requests', updated);
  return saved;
}

export async function submitOrder(fields, items) {
  const draft = { id: makeReference('MJ-O'), status: 'Not sent', created_at: new Date().toISOString(), items, ...fields };
  const client = await getSupabase();
  if (!client || !ORDER_SUBMIT_FUNCTION) {
    return { ...draft, delivered: false, error: 'Online order intake is not connected yet.' };
  }

  const body = {
    customer: {
      name: fields.customer_name,
      phone: fields.customer_phone,
      email: fields.customer_email || null,
      delivery_method: fields.delivery_method || null,
      delivery_address: fields.delivery_address || null,
      notes: fields.notes || null
    },
    // Prices are deliberately omitted. The database reads the current catalogue price.
    items: items.map(({ productId, quantity }) => ({ product_id: productId, quantity }))
  };

  let data;
  let error;
  try {
    ({ data, error } = await client.functions.invoke(ORDER_SUBMIT_FUNCTION, { body }));
  } catch (caught) {
    return { ...draft, delivered: false, error: caught?.message || 'The order could not be sent.' };
  }

  const order = data?.order;
  const savedItems = Array.isArray(order?.items) ? order.items : [];
  const validItems = savedItems.length > 0 && savedItems.every(item =>
    (item.product_name || item.name) &&
    Number.isInteger(Number(item.quantity)) && Number(item.quantity) > 0 &&
    Number.isFinite(Number(item.unit_price)) && Number(item.unit_price) >= 0 &&
    Number.isFinite(Number(item.line_total)) && Number(item.line_total) >= 0
  );
  const validTotals = ['subtotal', 'delivery_fee', 'total_amount'].every(key =>
    Number.isFinite(Number(order?.[key])) && Number(order[key]) >= 0
  );
  if (error || !order?.id || !order?.order_number || !order.customer_name || !order.customer_phone || !validItems || !validTotals) {
    const message = await invokeErrorMessage(error, data, 'The order was not saved to Supabase.');
    console.error('Trusted order submission failed:', message);
    return { ...draft, delivered: false, error: message };
  }

  const saved = {
    ...order,
    total: Number(order.total_amount),
    total_amount: Number(order.total_amount),
    subtotal: Number(order.subtotal),
    delivery_fee: Number(order.delivery_fee),
    items: savedItems.map(item => ({ ...item, name: item.product_name || item.name })),
    delivered: true,
    database_saved: true
  };
  const orders = readStore('mj:v2:orders', []);
  orders.unshift(saved);
  writeStore('mj:v2:orders', orders);
  return saved;
}

export async function trackRequest(reference, phone) {
  const client = await getSupabase();
  if (!client || !TRACK_REQUEST_FUNCTION) return { error: 'Request tracking is not connected.' };
  try {
    const { data, error } = await client.functions.invoke(TRACK_REQUEST_FUNCTION, {
      body: { reference, phone }
    });
    if (error || !data?.request) {
      return { error: await invokeErrorMessage(error, data, 'No matching request was found.') };
    }
    return { request: data.request };
  } catch (error) {
    return { error: error?.message || 'We could not look up that request right now.' };
  }
}
