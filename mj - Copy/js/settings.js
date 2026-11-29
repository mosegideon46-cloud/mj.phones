import { normalizeKenyanPhone, whatsappLink, callLink } from './utils.js';
import { getSupabase } from './supabase.js';

// Defaults from the supplied project blueprint. Public contact values can be
// overridden in the owner dashboard and read from the approved public settings.
export const DEFAULT_BUSINESS_SETTINGS = Object.freeze({
  business_name: 'MJ Phones and Accessories',
  whatsapp_number: '0735050020',
  call_number: '0792905740',
  currency: 'KSh'
});

const displayMoney = (value, settings) =>
  `${settings.currency || 'KSh'} ${Number(value || 0).toLocaleString('en-KE', { maximumFractionDigits: 2 })}`;

export function contactLinks(settings = DEFAULT_BUSINESS_SETTINGS) {
  return {
    whatsappHref: whatsappLink(settings.whatsapp_number),
    callHref: callLink(settings.call_number),
    whatsappNumber: normalizeKenyanPhone(settings.whatsapp_number),
    callNumber: normalizeKenyanPhone(settings.call_number)
  };
}

export function buildOrderMessage(order, settings = DEFAULT_BUSINESS_SETTINGS) {
  const items = (order.items || []).map((item, index) => {
    const name = item.name || item.product_name || 'Product';
    const quantity = Number(item.quantity) || 0;
    const unitPrice = Number(item.unit_price) || 0;
    const lineTotal = Number(item.line_total ?? unitPrice * quantity) || 0;
    return `${index + 1}. ${name} — ${quantity} × ${displayMoney(unitPrice, settings)} = ${displayMoney(lineTotal, settings)}`;
  });
  const reference = order.order_number || (order.database_saved ? order.id : 'Not saved');
  const phone = order.customer_phone || order.phone || order.customer?.phone || '';
  const subtotal = Number(order.subtotal ?? order.items?.reduce((sum, item) => sum + (Number(item.line_total) || 0), 0)) || 0;
  const isSaved = order.database_saved === true;
  const deliveryFee = isSaved ? (Number(order.delivery_fee) || 0) : null;
  const total = isSaved ? (Number(order.total_amount ?? order.total ?? subtotal + deliveryFee) || 0) : null;

  return [
    `Hello ${settings.business_name}!`,
    '',
    isSaved
      ? 'I submitted this order through your website. Please confirm availability and delivery.'
      : 'I could not complete online checkout, so I am sending my order request here. Please confirm the catalogue prices.',
    '',
    'ORDER DETAILS',
    `Reference: ${reference}`,
    `Customer: ${order.customer_name || order.name || ''}`,
    `Phone: ${phone}`,
    '',
    'Products:',
    items.length ? items.join('\n') : 'Product details pending confirmation.',
    '',
    `Subtotal: ${displayMoney(subtotal, settings)}`,
    `Delivery fee: ${isSaved ? displayMoney(deliveryFee, settings) : 'To be confirmed'}`,
    `TOTAL: ${isSaved ? displayMoney(total, settings) : displayMoney(subtotal, settings) + ' + delivery to be confirmed'}`,
    `Delivery method: ${order.delivery_method === 'pickup' ? 'Store pickup' : 'Delivery'}`,
    `Delivery location: ${order.delivery_method === 'pickup' ? 'Store pickup' : (order.delivery_address || order.delivery_location || order.town || 'To be confirmed')}`,
    order.notes ? `Order notes: ${order.notes}` : '',
    '',
    'Please reply to confirm the order and next steps.',
    'Thank you.'
  ].filter(Boolean).join('\n');
}

export function buildServiceRequestMessage(request, kind, settings = DEFAULT_BUSINESS_SETTINGS) {
  const reference = request.repair_number || request.booking_number || (request.delivered ? request.id : 'Not saved');
  const statusLine = request.delivered
    ? `I submitted a ${kind === 'repair' ? 'repair' : 'doorstep service'} request through your website.`
    : `I could not submit the ${kind === 'repair' ? 'repair' : 'doorstep service'} request online, so I am sending it here.`;
  const lines = [
    `Hello ${settings.business_name}!`,
    '',
    statusLine,
    '',
    `Reference: ${reference}`,
    `Customer: ${request.customer_name || ''}`,
    `Phone: ${request.customer_phone || request.phone || ''}`,
    `Device: ${[request.device_brand, request.device_model].filter(Boolean).join(' ') || request.device_type || ''}`,
    `Issue: ${request.reported_problem || ''}`
  ];
  if (kind === 'doorstep') {
    lines.push(
      `Location: ${[request.area, request.town, request.county].filter(Boolean).join(', ')}`,
      `Address: ${request.physical_address || ''}`,
      `Preferred appointment: ${request.appointment_date || ''} ${String(request.appointment_time || '').slice(0, 5)}`,
      `Service fee: ${request.delivered ? displayMoney(request.service_fee, settings) : 'To be confirmed'}`
    );
    if (request.directions) lines.push(`Directions: ${request.directions}`);
    if (request.customer_notes) lines.push(`Notes: ${request.customer_notes}`);
  } else if (request.device_condition) {
    lines.push(`Device condition: ${request.device_condition}`);
  }
  lines.push('', 'Please confirm the request and next steps.', 'Thank you.');
  return lines.join('\n');
}

export async function loadBusinessSettings() {
  const defaults = {
    ...DEFAULT_BUSINESS_SETTINGS,
    contact_email: '',
    business_address: '',
    delivery_fee: 0,
    doorstep_service_fee: 0
  };
  const client = await getSupabase();
  if (!client) return defaults;
  const { data, error } = await client.from('business_settings')
    .select('setting_key,setting_value')
    .in('setting_key', Object.keys(defaults));
  if (error) {
    console.warn('Business settings are using defaults until public settings access is enabled:', error.message);
    return defaults;
  }
  return { ...defaults, ...Object.fromEntries((data || []).map(row => [row.setting_key, row.setting_value])) };
}
