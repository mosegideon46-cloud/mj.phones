import { requireAdmin, signOut } from './supabase.js';
import { $, escapeHtml as esc, money, normalizeKenyanPhone } from './utils.js';
import { DEFAULT_BUSINESS_SETTINGS } from './settings.js';

const root = $('#app');
const state = { client: null, user: null, role: null, tab: 'overview', products: [], categories: [], staff: [], orders: [], repairs: [], settings: { ...DEFAULT_BUSINESS_SETTINGS }, refreshTimer: null, liveChannel: null };
const allTabs = [['overview', 'Overview'], ['orders', 'Orders'], ['doorstep', 'Doorstep service'], ['repairs', 'Repairs'], ['products', 'Products & prices'], ['inventory', 'Inventory'], ['categories', 'Categories'], ['settings', 'Business settings'], ['staff', 'Staff access']];
const tabsForRole = () => state.role === 'owner' ? allTabs : state.role === 'manager'
  ? allTabs.filter(([id]) => !['settings', 'staff'].includes(id))
  : state.role === 'sales' ? allTabs.filter(([id]) => id === 'orders')
  : allTabs.filter(([id]) => ['doorstep', 'repairs'].includes(id));
const orderStatuses = ['pending', 'confirmed', 'processing', 'ready', 'shipped', 'delivered', 'cancelled'];
const repairStatuses = ['received', 'diagnosing', 'awaiting_approval', 'awaiting_parts', 'in_repair', 'completed', 'collected', 'cancelled'];
const bookingStatuses = ['pending', 'confirmed', 'technician_assigned', 'on_the_way', 'in_progress', 'completed', 'cancelled'];
const settingKeys = ['business_name', 'call_number', 'whatsapp_number', 'contact_email', 'business_address', 'currency', 'delivery_fee', 'doorstep_service_fee'];

const title = value => String(value || '').replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase());
const dateText = value => value ? new Date(value).toLocaleString('en-KE', { dateStyle: 'medium', timeStyle: 'short' }) : 'â';
const statusField = (list, value, key) => '<select data-field="' + key + '">' + list.map(item => '<option value="' + esc(item) + '"' + (item === value ? ' selected' : '') + '>' + esc(title(item)) + '</option>').join('') + '</select>';
const message = (text, kind = '') => { const el = $('#admin-feedback'); if (el) { el.hidden = !text; el.className = 'admin-feedback ' + kind; el.textContent = text; } };
const productIssue = text => { const feedback = $('#product-form-feedback'); if (feedback) { feedback.hidden = false; feedback.className = 'admin-feedback error'; feedback.textContent = text; } message(text, 'error'); };

function shell() {
  root.innerHTML = '<div class="admin-app"><aside class="admin-sidebar"><a class="admin-brand" href="../index.html"><span class="admin-brand-mark">MJ</span><span><b>MJ PHONES</b><small>STAFF WORKSPACE</small></span></a><div class="admin-side-label">WORKSPACE</div><nav class="admin-nav" aria-label="Admin sections">' +
    tabsForRole().map(([id, name]) => '<button class="admin-nav-item' + (id === state.tab ? ' active' : '') + '" data-tab="' + id + '">' + name + '</button>').join('') +
    '</nav><div class="admin-side-account"><span class="admin-avatar">MJ</span><div><b>' + esc(state.user.email || '') + '</b><small>' + esc(title(state.role)) + ' access</small></div></div><button class="admin-signout" data-signout>Sign out</button></aside><main class="admin-main"><header class="admin-topbar"><span>' + esc(title(state.role)) + ' workspace</span><a class="admin-store-link" href="../index.html" target="_blank" rel="noopener">View storefront â</a></header><div class="admin-main-inner"><div class="admin-title-row"><div><span class="admin-eyebrow">MJ PHONES & ACCESSORIES</span><h1 id="admin-title"></h1><p id="admin-description"></p></div><button class="admin-mobile-menu" data-menu>â°</button></div><div id="admin-feedback" class="admin-feedback" role="status" hidden></div><section id="admin-content"></section></div></main></div><dialog id="product-dialog" class="admin-dialog"></dialog>';
  root.addEventListener('click', clickAction);
  root.addEventListener('submit', submitAction);
  root.addEventListener('input', inputAction);
  setTitle();
}
function setTitle() {
  const descriptions = { overview: 'A quick view of shop activity and service queues.', orders: 'Review customer details and update fulfilment status.', doorstep: 'Assign technicians and update doorstep visits.', repairs: 'Manage estimates, repair progress and customer updates.', products: 'Add products, upload photos, set prices and publish them.', inventory: 'Record stock in and adjustments with a movement history.', categories: 'Organize catalogue groups customers can browse.', settings: 'Update public contact details and owner sign-in settings.', staff: 'Grant staff access to existing customer accounts.' };
  $('#admin-title').textContent = title(state.tab);
  $('#admin-description').textContent = descriptions[state.tab] || '';
}
async function openTab(name) {
  state.tab = name;
  document.querySelectorAll('[data-tab]').forEach(button => button.classList.toggle('active', button.dataset.tab === name));
  setTitle();
  message('');
  const content = $('#admin-content');
  content.innerHTML = '<div class="admin-loading">Loading ' + esc(title(name).toLowerCase()) + 'â¦</div>';
  try {
    if (name === 'overview') await overview(content);
    if (name === 'orders') await orders(content);
    if (name === 'doorstep') await bookings(content);
    if (name === 'repairs') await repairs(content);
    if (name === 'products') await products(content);
    if (name === 'inventory') await inventory(content);
    if (name === 'categories') await categories(content);
    if (name === 'settings') await settings(content);
    if (name === 'staff') await staffAccess(content);
  } catch (error) { content.innerHTML = '<div class="admin-empty"><b>Could not load this section.</b><p>' + esc(error.message) + '</p></div>'; }
}
async function clickAction(event) {
  const productSave = event.target.closest('[data-product-save]');
  if (productSave) return saveProductFromButton(productSave);
  const tab = event.target.closest('[data-tab]');
  if (tab) { await openTab(tab.dataset.tab); document.querySelector('.admin-sidebar')?.classList.remove('open'); return; }
  if (event.target.closest('[data-menu]')) { document.querySelector('.admin-sidebar')?.classList.toggle('open'); return; }
  if (event.target.closest('[data-signout]')) { await signOut(); location.href = 'login.html'; return; }
  const button = event.target.closest('[data-order-save]');
  if (button) return updateOrder(button);
  const booking = event.target.closest('[data-booking-save]');
  if (booking) return updateBooking(booking);
  const repair = event.target.closest('[data-repair-save]');
  if (repair) return updateRepair(repair);
  const roleSave = event.target.closest('[data-staff-save]');
  if (roleSave) return saveStaffRole(roleSave);
  const edit = event.target.closest('[data-product-edit]');
  if (edit) return openProduct(state.products.find(item => item.id === edit.dataset.productEdit) || null);
  const toggle = event.target.closest('[data-product-toggle]');
  if (toggle) return toggleProduct(toggle);
  if (event.target.closest('[data-category-add]')) { $('#category-new').hidden = !$('#category-new').hidden; return; }
  if (event.target.closest('[data-close-dialog]')) $('#product-dialog').close();
}
function inputAction(event) {
  if (event.target.matches('[data-order-search]')) {
    const query = event.target.value.trim().toLowerCase();
    document.querySelectorAll('[data-order-card]').forEach(card => { card.hidden = !card.dataset.search.includes(query); });
  }
}
async function submitAction(event) {
  const form = event.target;
  if (form.id === 'product-form') {
    event.preventDefault();
    event.stopPropagation();
    return saveProductFromButton(form.querySelector('[data-product-save]'));
  }
  else if (form.id === 'category-new') { event.preventDefault(); await addCategory(form); }
  else if (form.matches('[data-category-form]')) { event.preventDefault(); await saveCategory(form); }
  else if (form.id === 'settings-form') { event.preventDefault(); await saveSettings(form); }
  else if (form.id === 'owner-email-form') { event.preventDefault(); await changeOwnerEmail(form); }
  else if (form.matches('[data-stock-form]')) { event.preventDefault(); await adjustStock(form); }
}
async function rowCount(table) {
  const { count, error } = await state.client.from(table).select('id', { count: 'exact', head: true });
  if (error) throw error;
  return count || 0;
}
const empty = text => '<div class="admin-empty">' + esc(text) + '</div>';
async function overview(content) {
  const [orderCount, bookingCount, repairCount, productCount, recent] = await Promise.all([
    rowCount('orders'), rowCount('doorstep_bookings'), rowCount('repairs'), rowCount('products'),
    state.client.from('orders').select('id,order_number,customer_name,status,total_amount,created_at').order('created_at', { ascending: false }).limit(6)
  ]);
  if (recent.error) throw recent.error;
  const cards = [['Orders', orderCount, 'orders'], ['Doorstep bookings', bookingCount, 'doorstep'], ['Repairs', repairCount, 'repairs'], ['Products', productCount, 'products']];
  content.innerHTML = '<div class="admin-stats">' + cards.map(card => '<button class="admin-stat-card" data-tab="' + card[2] + '"><span>' + card[0] + '</span><b>' + card[1] + '</b><small>Open â</small></button>').join('') + '</div><div class="admin-panel"><div class="admin-panel-head"><div><h2>Recent orders</h2><p>Latest records saved in Supabase.</p></div><button class="admin-button secondary" data-tab="orders">Manage orders â</button></div>' + orderTable(recent.data || []) + '</div><div class="admin-intake-note"><b>Online requests save to Supabase.</b><p>New orders, repairs and doorstep bookings appear here after the customer submits their form.</p></div>';
}
function orderTable(rows) {
  if (!rows.length) return empty('No orders are recorded yet.');
  return '<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Order</th><th>Customer</th><th>Status</th><th>Total</th><th>Date</th></tr></thead><tbody>' + rows.map(row => '<tr><td><b>' + esc(row.order_number) + '</b></td><td>' + esc(row.customer_name) + '</td><td>' + esc(title(row.status)) + '</td><td>' + money(row.total_amount) + '</td><td>' + esc(dateText(row.created_at)) + '</td></tr>').join('') + '</tbody></table></div>';
}
async function orders(content) {
  const { data, error } = await state.client.from('orders').select('id,order_number,customer_name,customer_phone,customer_email,delivery_method,delivery_address,subtotal,delivery_fee,total_amount,status,notes,created_at,order_items(product_name,quantity,unit_price,line_total),payments(amount,payment_method,status)').order('created_at', { ascending: false }).limit(200);
  if (error) throw error;
  state.orders = data || [];
  content.innerHTML = '<div class="admin-toolbar"><div><h2>Order management</h2><p>Customer contacts, items and fulfilment details.</p></div><input data-order-search class="admin-search" type="search" placeholder="Search orders or customers"></div><div class="admin-intake-note"><b>Website orders are saved here automatically.</b><p>Customers are shown the saved prices and total in WhatsApp, then tap Send to notify the business.</p></div><div id="order-list">' +
    (state.orders.length ? state.orders.map(row => {
      const items = row.order_items || [];
      const payment = (row.payments || []).map(item => title(item.status) + ' Â· ' + title(item.payment_method) + ' Â· ' + money(item.amount)).join('<br>') || 'No payment record';
      const search = [row.order_number, row.customer_name, row.customer_phone, row.customer_email, row.status].join(' ').toLowerCase();
      return '<article class="admin-record" data-order-card data-search="' + esc(search) + '"><div class="admin-record-head"><div><span class="admin-eyebrow">ORDER</span><h3>' + esc(row.order_number) + '</h3><p>' + esc(row.customer_name) + ' Â· <a href="tel:' + esc(row.customer_phone || '') + '">' + esc(row.customer_phone || 'No phone') + '</a></p><p>' + esc(row.customer_email || 'No email provided') + '</p></div><strong>' + money(row.total_amount) + '</strong><small>Items ' + money(row.subtotal) + ' | delivery ' + money(row.delivery_fee) + '</small></div><div class="admin-record-grid"><div><small>DELIVERY</small><p>' + esc(title(row.delivery_method)) + '</p><p>' + esc(row.delivery_address || 'Address not provided') + '</p></div><div><small>PAYMENT</small><p>' + payment + '</p></div><div><small>PLACED</small><p>' + esc(dateText(row.created_at)) + '</p></div></div><ul class="admin-item-list">' + (items.length ? items.map(item => '<li>' + esc(item.product_name) + ' Ã ' + item.quantity + '<span>' + money(item.unit_price) + ' each | line ' + money(item.line_total) + '</span></li>').join('') : '<li>No line items saved</li>') + '</ul>' + (row.notes ? '<p class="admin-muted">Notes: ' + esc(row.notes) + '</p>' : '') + '<div class="admin-record-actions"><label>Status' + statusField(orderStatuses, row.status, 'status') + '</label><button class="admin-button" data-order-save="' + esc(row.id) + '">Save order</button></div></article>';
    }).join('') : empty('No orders are recorded yet.')) + '</div>';
}
async function updateOrder(button) {
  const status = button.closest('.admin-record').querySelector('[data-field="status"]').value;
  button.disabled = true;
  const { error } = await state.client.from('orders').update({ status, updated_at: new Date().toISOString() }).eq('id', button.dataset.orderSave);
  button.disabled = false;
  if (error) return message('Order was not updated: ' + error.message, 'error');
  const row = state.orders.find(item => item.id === button.dataset.orderSave);
  if (row) row.status = status;
  message('Order status saved.', 'success');
}
async function loadStaff() {
  if (state.role === 'technician') {
    state.staff = [{ id: state.user.id, full_name: state.user.user_metadata?.full_name || state.user.email || 'Assigned technician', role: 'technician' }];
    return;
  }
  const { data, error } = await state.client.from('profiles').select('id,full_name,role').in('role', ['owner', 'manager', 'sales', 'technician']).order('full_name');
  if (error) throw error;
  state.staff = data || [];
}
function staffSelect(selected) {
  return '<select data-field="assigned_to"><option value="">Unassigned</option>' + state.staff.map(person => '<option value="' + esc(person.id) + '"' + (selected === person.id ? ' selected' : '') + '>' + esc(person.full_name || title(person.role)) + ' Â· ' + esc(person.role) + '</option>').join('') + '</select>';
}
async function bookings(content) {
  await loadStaff();
  const { data, error } = await state.client.from('doorstep_bookings').select('id,booking_number,customer_name,customer_phone,device_brand,device_model,reported_problem,county,town,area,physical_address,directions,appointment_date,appointment_time,service_fee,assigned_to,status,customer_notes,created_at').order('created_at', { ascending: false }).limit(200);
  if (error) throw error;
  content.innerHTML = '<div class="admin-toolbar"><div><h2>Doorstep bookings</h2><p>Confirm appointments, assign technicians and update service fees.</p></div></div><div class="admin-intake-note"><b>Website bookings are saved here automatically.</b><p>Confirm the visit, set its service fee and assign a technician.</p></div>' +
    (data?.length ? data.map(row => '<article class="admin-record"><div class="admin-record-head"><div><span class="admin-eyebrow">BOOKING</span><h3>' + esc(row.booking_number) + '</h3><p>' + esc(row.customer_name) + ' Â· <a href="tel:' + esc(row.customer_phone || '') + '">' + esc(row.customer_phone || '') + '</a></p></div></div><div class="admin-record-grid"><div><small>DEVICE / ISSUE</small><p>' + esc([row.device_brand, row.device_model].filter(Boolean).join(' ')) + '</p><p>' + esc(row.reported_problem || 'â') + '</p></div><div><small>LOCATION</small><p>' + esc([row.area, row.town, row.county].filter(Boolean).join(', ')) + '</p><p>' + esc(row.physical_address || 'â') + '</p>' + (row.directions ? '<p>' + esc(row.directions) + '</p>' : '') + '</div><div><small>APPOINTMENT</small><p>' + esc(row.appointment_date || 'To confirm') + ' ' + esc(String(row.appointment_time || '').slice(0, 5)) + '</p><p>Fee: ' + money(row.service_fee) + '</p></div></div>' + (row.customer_notes ? '<p class="admin-muted">Customer notes: ' + esc(row.customer_notes) + '</p>' : '') + '<div class="admin-record-actions"><label>Status' + statusField(bookingStatuses, row.status, 'status') + '</label><label>Technician' + staffSelect(row.assigned_to) + '</label><label>Service fee<input data-field="service_fee" type="number" min="0" step="0.01" value="' + esc(row.service_fee ?? 0) + '"></label><button class="admin-button" data-booking-save="' + esc(row.id) + '">Save booking</button></div></article>').join('') : empty('No doorstep bookings are recorded yet.'));
}
async function updateBooking(button) {
  const card = button.closest('.admin-record');
  const fee = Number(card.querySelector('[data-field="service_fee"]').value);
  if (!Number.isFinite(fee) || fee < 0) return message('Enter a valid service fee.', 'error');
  const patch = { status: card.querySelector('[data-field="status"]').value, assigned_to: card.querySelector('[data-field="assigned_to"]').value || null, service_fee: fee, updated_at: new Date().toISOString() };
  button.disabled = true;
  const { error } = await state.client.from('doorstep_bookings').update(patch).eq('id', button.dataset.bookingSave);
  button.disabled = false;
  if (error) return message('Booking was not updated: ' + error.message, 'error');
  message('Doorstep booking saved.', 'success');
}
async function repairs(content) {
  await loadStaff();
  const { data, error } = await state.client.from('repairs').select('id,repair_number,customer_name,customer_phone,device_type,device_brand,device_model,reported_problem,device_condition,diagnosis,estimated_cost,final_cost,assigned_to,status,received_at,created_at').order('created_at', { ascending: false }).limit(200);
  if (error) throw error;
  state.repairs = data || [];
  content.innerHTML = '<div class="admin-toolbar"><div><h2>Repair management</h2><p>Track progress, assignments, estimates and customer updates.</p></div></div><div class="admin-intake-note"><b>Website repair requests are saved here automatically.</b><p>Update the diagnosis, estimate, technician and customer-visible progress messages.</p></div>' +
    (state.repairs.length ? state.repairs.map(row => '<article class="admin-record"><div class="admin-record-head"><div><span class="admin-eyebrow">REPAIR</span><h3>' + esc(row.repair_number) + '</h3><p>' + esc(row.customer_name) + ' Â· <a href="tel:' + esc(row.customer_phone || '') + '">' + esc(row.customer_phone || '') + '</a></p></div></div><div class="admin-record-grid"><div><small>DEVICE</small><p>' + esc([row.device_brand, row.device_model].filter(Boolean).join(' ')) + '</p><p>' + esc(row.device_type || '') + '</p></div><div><small>ISSUE</small><p>' + esc(row.reported_problem || 'â') + '</p><p>' + esc(row.device_condition || '') + '</p></div><div><small>RECEIVED</small><p>' + esc(dateText(row.received_at || row.created_at)) + '</p></div></div><div class="admin-record-actions admin-repair-actions"><label>Status' + statusField(repairStatuses, row.status, 'status') + '</label><label>Technician' + staffSelect(row.assigned_to) + '</label><label>Estimate<input data-field="estimated_cost" type="number" min="0" step="0.01" value="' + esc(row.estimated_cost ?? '') + '"></label><label>Final cost<input data-field="final_cost" type="number" min="0" step="0.01" value="' + esc(row.final_cost ?? '') + '"></label><label class="admin-wide">Diagnosis<textarea data-field="diagnosis">' + esc(row.diagnosis || '') + '</textarea></label><label class="admin-wide">Customer update<textarea data-field="message" placeholder="Optional progress message"></textarea></label><label class="admin-check"><input data-field="visible" type="checkbox" checked> Show update to customer</label><button class="admin-button" data-repair-save="' + esc(row.id) + '">Save repair</button></div></article>') : empty('No repair jobs are recorded yet.'));
}
async function updateRepair(button) {
  const card = button.closest('.admin-record');
  const status = card.querySelector('[data-field="status"]').value;
  const estimateText = card.querySelector('[data-field="estimated_cost"]').value;
  const finalText = card.querySelector('[data-field="final_cost"]').value;
  const estimate = estimateText === '' ? null : Number(estimateText);
  const finalCost = finalText === '' ? null : Number(finalText);
  if ([estimate, finalCost].some(value => value !== null && (!Number.isFinite(value) || value < 0))) return message('Enter valid non-negative repair costs.', 'error');
  const previous = state.repairs.find(item => item.id === button.dataset.repairSave);
  const patch = { status, assigned_to: card.querySelector('[data-field="assigned_to"]').value || null, estimated_cost: estimate, final_cost: finalCost, diagnosis: card.querySelector('[data-field="diagnosis"]').value.trim() || null, updated_at: new Date().toISOString() };
  button.disabled = true;
  const { error } = await state.client.from('repairs').update(patch).eq('id', button.dataset.repairSave);
  if (error) { button.disabled = false; return message('Repair was not updated: ' + error.message, 'error'); }
  const note = card.querySelector('[data-field="message"]').value.trim();
  if (note) {
    const { error: logError } = await state.client.from('repair_updates').insert({ repair_id: button.dataset.repairSave, status, update_message: note, updated_by: state.user.id, is_customer_visible: card.querySelector('[data-field="visible"]').checked });
    if (logError) { button.disabled = false; return message('Repair saved, but update history failed: ' + logError.message, 'error'); }
  }
  button.disabled = false;
  if (previous) Object.assign(previous, patch);
  message('Repair and customer update saved.', 'success');
}
async function loadCatalog() {
  const [cats, items] = await Promise.all([
    state.client.from('categories').select('id,name,description,is_active').order('name'),
    state.client.from('products').select('id,category_id,name,brand,model,description,buying_price,selling_price,stock_quantity,low_stock_threshold,image_url,is_active,created_at,updated_at').order('created_at', { ascending: false }).limit(500)
  ]);
  if (cats.error) throw cats.error;
  if (items.error) throw items.error;
  state.categories = cats.data || [];
  state.products = items.data || [];
}
async function products(content) {
  // Keep the primary action visible even when catalogue reads fail or the shop is empty.
  content.innerHTML = '<div class="admin-toolbar"><div><h2>Products and prices</h2><p>Upload products, set prices and publish them to the storefront.</p></div><button class="admin-button" data-product-edit="">＋ Add product</button></div><div id="product-load-error"></div><div id="product-table" class="admin-panel admin-table-wrap"><div class="admin-loading">Loading products…</div></div>';
  try {
    await loadCatalog();
  } catch (error) {
    $('#product-load-error').innerHTML = '<div class="admin-intake-note"><b>The catalogue could not be read.</b><p>' + esc(error.message) + '</p><p>The Add product form is still available. Check your staff role if saving is denied.</p></div>';
    $('#product-table').innerHTML = empty('No products are available to display.');
    return;
  }
  const rows = state.products.length ? state.products.map(item => '<tr><td><div class="admin-product-cell">' + (item.image_url ? '<img src="' + esc(item.image_url) + '" alt="">' : '<span class="admin-product-placeholder">MJ</span>') + '<div><b>' + esc(item.name) + '</b><small>' + esc([item.brand, item.model].filter(Boolean).join(' · ')) + '</small></div></div></td><td>' + esc(state.categories.find(cat => cat.id === item.category_id)?.name || 'Uncategorized') + '</td><td>' + money(item.selling_price) + '</td><td>' + Number(item.stock_quantity) + '</td><td>' + (item.is_active ? 'Published' : 'Hidden') + '</td><td><button class="admin-button secondary small" data-product-edit="' + esc(item.id) + '">Edit</button> <button class="admin-button text small" data-product-toggle="' + esc(item.id) + '">' + (item.is_active ? 'Hide' : 'Publish') + '</button></td></tr>').join('') : '<tr><td colspan="6">' + empty('No products yet. Select Add product to create the first catalogue item.') + '</td></tr>';
  $('#product-table').innerHTML = '<table class="admin-table"><thead><tr><th>Product</th><th>Category</th><th>Selling price</th><th>Stock</th><th>Storefront</th><th>Action</th></tr></thead><tbody>' + rows + '</tbody></table><p class="admin-footnote">Photos are stored in the public product-images bucket.</p>';
}function openProduct(item) {
  const dialog = $('#product-dialog');
  const cats = '<option value="">Uncategorized</option>' + state.categories.filter(cat => cat.is_active).map(cat => '<option value="' + esc(cat.id) + '"' + (item?.category_id === cat.id ? ' selected' : '') + '>' + esc(cat.name) + '</option>').join('');
  const stockControl = item
    ? '<p class="admin-footnote admin-wide">Stock on hand: <b>' + Number(item.stock_quantity) + '</b>. Use Inventory to record stock changes.</p>'
    : '<label>Opening stock<input name="initial_stock" type="number" min="0" step="1" required value="0"></label>';
  dialog.innerHTML = '<form id="product-form" class="admin-form"><div class="admin-dialog-head"><div><span class="admin-eyebrow">CATALOGUE</span><h2>' + (item ? 'Edit product' : 'Add product') + '</h2></div><button type="button" class="admin-icon-button" data-close-dialog>×</button></div><input type="hidden" name="id" value="' + esc(item?.id || '') + '"><div class="admin-form-grid"><label>Name *<input name="name" required value="' + esc(item?.name || '') + '"></label><label>Category<select name="category_id">' + cats + '</select></label><label>Brand<input name="brand" value="' + esc(item?.brand || '') + '"></label><label>Model<input name="model" value="' + esc(item?.model || '') + '"></label><label>Buying price<input name="buying_price" type="number" min="0" step="0.01" required value="' + esc(item?.buying_price ?? 0) + '"></label><label>Selling price *<input name="selling_price" type="number" min="0" step="0.01" required value="' + esc(item?.selling_price ?? '') + '"></label>' + stockControl + '<label>Low-stock alert at<input name="low_stock_threshold" type="number" min="0" step="1" required value="' + esc(item?.low_stock_threshold ?? 5) + '"></label><label>Product photo<input name="image" type="file" accept="image/jpeg,image/png,image/webp"><small>JPEG, PNG, WebP · up to 5 MB</small></label><label class="admin-wide">Description<textarea name="description" rows="4">' + esc(item?.description || '') + '</textarea></label><label class="admin-check"><input type="checkbox" name="is_active"' + (item?.is_active === false ? '' : ' checked') + '> Publish on storefront</label></div><div id="product-form-feedback" class="admin-feedback" role="status" hidden></div><div class="admin-form-actions"><button class="admin-button secondary" type="button" data-close-dialog>Cancel</button><button class="admin-button" type="button" data-product-save>Save product</button></div></form>';
  dialog.querySelector('#product-form').addEventListener('submit', event => {
    event.preventDefault();
    event.stopPropagation();
    void saveProductFromButton(dialog.querySelector('[data-product-save]'));
  });
  dialog.showModal();
}
async function saveProductFromButton(button) {
  const form = button?.closest('#product-form');
  if (!form || !form.reportValidity() || button.disabled) return;
  button.disabled = true;
  button.textContent = 'Saving product…';
  try { await saveProduct(form); }
  catch (error) { console.error('Product save failed:', error); productIssue('Product could not be saved: ' + (error?.message || 'Unexpected error. Check your connection and try again.')); }
  finally { if (button.isConnected) { button.disabled = false; button.textContent = 'Save product'; } }
}
async function saveProduct(form) {
  const values = Object.fromEntries(new FormData(form).entries());
  const id = values.id || null;
  const initialStock = Number(values.initial_stock || 0);
  const threshold = Number(values.low_stock_threshold);
  const file = form.elements.image.files[0];
  let imageUrl = state.products.find(item => item.id === id)?.image_url || null;
  let uploaded = null;
  if (file) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) return productIssue('Choose a JPEG, PNG or WebP image no larger than 5 MB.');
    const ext = file.type === 'image/jpeg' ? 'jpg' : file.type.split('/')[1];
    uploaded = state.user.id + '/' + (crypto.randomUUID ? crypto.randomUUID() : Date.now()) + '.' + ext;
    const { error } = await state.client.storage.from('product-images').upload(uploaded, file, { contentType: file.type, cacheControl: '3600', upsert: false });
    if (error) return productIssue('Photo upload failed: ' + error.message);
    imageUrl = state.client.storage.from('product-images').getPublicUrl(uploaded).data.publicUrl;
  }
  const product = { category_id: values.category_id || null, name: values.name.trim(), brand: values.brand.trim() || null, model: values.model.trim() || null, description: values.description.trim() || null, buying_price: Number(values.buying_price), selling_price: Number(values.selling_price), low_stock_threshold: threshold, image_url: imageUrl, is_active: form.elements.is_active.checked, updated_at: new Date().toISOString() };
  if (!id) product.stock_quantity = 0;
  if (!product.name || !Number.isFinite(product.buying_price) || product.buying_price < 0 || !Number.isFinite(product.selling_price) || product.selling_price < 0 || !Number.isInteger(threshold) || threshold < 0 || (!id && (!Number.isInteger(initialStock) || initialStock < 0))) {
    if (uploaded) await state.client.storage.from('product-images').remove([uploaded]);
    return productIssue('Check the product name, prices, stock amount and low-stock alert.');
  }
  const result = id
    ? await state.client.from('products').update(product).eq('id', id)
    : await state.client.from('products').insert(product).select('id').single();
  if (result.error) {
    if (uploaded) await state.client.storage.from('product-images').remove([uploaded]);
    return productIssue('Product was not saved: ' + result.error.message);
  }
  const productId = id || result.data?.id;
  if (!id && initialStock > 0) {
    const { error } = await state.client.rpc('owner_adjust_stock', { p_product_id: productId, p_delta: initialStock, p_reason: 'Opening stock when product was added' });
    if (error) {
      await state.client.from('products').delete().eq('id', productId);
      if (uploaded) await state.client.storage.from('product-images').remove([uploaded]);
      return productIssue('Product was rolled back because opening stock could not be recorded: ' + error.message);
    }
  }
  $('#product-dialog').close();
  message('Product saved.', 'success');
  await products($('#admin-content'));
}async function toggleProduct(button) {
  const item = state.products.find(row => row.id === button.dataset.productToggle);
  if (!item || !window.confirm((item.is_active ? 'Hide ' : 'Publish ') + item.name + '?')) return;
  const { error } = await state.client.from('products').update({ is_active: !item.is_active, updated_at: new Date().toISOString() }).eq('id', item.id);
  if (error) return message('Product was not updated: ' + error.message, 'error');
  message('Product visibility updated.', 'success');
  await products($('#admin-content'));
}
async function inventory(content) {
  await loadCatalog();
  const { data: movements, error } = await state.client.from('stock_movements').select('id,product_id,movement_type,quantity,notes,created_at,products(name)').order('created_at', { ascending: false }).limit(50);
  if (error) throw error;
  const rows = state.products.length ? state.products.map(item => {
    const quantity = Number(item.stock_quantity) || 0;
    const threshold = Number(item.low_stock_threshold ?? 5);
    return '<tr><td><b>' + esc(item.name) + '</b><small>' + esc([item.brand, item.model].filter(Boolean).join(' · ')) + '</small></td><td>' + quantity + '</td><td>' + threshold + '</td><td>' + (quantity <= threshold ? '<span class="admin-status warning">Low stock</span>' : '<span class="admin-status">In stock</span>') + '</td><td><form data-stock-form data-id="' + esc(item.id) + '" class="admin-stock-adjust"><input name="delta" aria-label="Stock adjustment" type="number" step="1" min="-' + quantity + '" value="1" required><input name="reason" aria-label="Reason for adjustment" placeholder="Reason" required><button class="admin-button secondary small">Adjust</button></form></td></tr>';
  }).join('') : '<tr><td colspan="5">' + empty('Add a product before recording inventory.') + '</td></tr>';
  const history = movements?.length ? '<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Product</th><th>Movement</th><th>Quantity</th><th>Reason</th><th>Date</th></tr></thead><tbody>' + movements.map(row => {
    const product = Array.isArray(row.products) ? row.products[0] : row.products;
    return '<tr><td>' + esc(product?.name || 'Product') + '</td><td>' + esc(title(row.movement_type)) + '</td><td>' + Number(row.quantity) + '</td><td>' + esc(row.notes || '') + '</td><td>' + esc(dateText(row.created_at)) + '</td></tr>';
  }).join('') + '</tbody></table></div>' : empty('Stock movement history will appear here.');
  content.innerHTML = '<div class="admin-toolbar"><div><h2>Inventory</h2><p>Adjust quantities with a reason. Every change is recorded in the stock ledger.</p></div></div><div class="admin-panel admin-table-wrap"><table class="admin-table"><thead><tr><th>Product</th><th>On hand</th><th>Alert at</th><th>Status</th><th>Record adjustment</th></tr></thead><tbody>' + rows + '</tbody></table></div><div class="admin-panel"><div class="admin-panel-head"><div><h2>Recent stock movements</h2><p>Latest 50 inventory changes.</p></div></div>' + history + '</div>';
}
async function adjustStock(form) {
  const delta = Number(form.elements.delta.value);
  const reason = form.elements.reason.value.trim();
  if (!Number.isInteger(delta) || delta === 0 || !reason) return message('Enter a non-zero whole number and a reason.', 'error');
  const button = form.querySelector('button');
  button.disabled = true;
  const { data, error } = await state.client.rpc('owner_adjust_stock', { p_product_id: form.dataset.id, p_delta: delta, p_reason: reason });
  button.disabled = false;
  if (error) return message('Stock was not changed: ' + error.message, 'error');
  const item = state.products.find(row => row.id === form.dataset.id);
  if (item) item.stock_quantity = Number(data);
  message('Stock adjusted and recorded in the inventory ledger.', 'success');
  await inventory($('#admin-content'));
}
async function staffAccess(content) {
  const { data, error } = await state.client.rpc('owner_list_accounts');
  if (error) throw error;
  const people = data || [];
  const choices = ['customer', 'manager', 'sales', 'technician'];
  const rows = people.map(person => '<tr><td><b>' + esc(person.full_name || 'Unnamed account') + '</b><small>' + esc(person.email || '') + '</small></td><td>' + (person.role === 'owner' ? '<span class="admin-status">Owner</span>' : '<select data-role-field>' + choices.map(role => '<option value="' + role + '"' + (person.role === role ? ' selected' : '') + '>' + esc(title(role)) + '</option>').join('') + '</select>') + '</td><td>' + (person.role === 'owner' ? 'Protected owner account' : '<button class="admin-button secondary small" data-staff-save="' + esc(person.profile_id) + '">Save role</button>') + '</td></tr>').join('');
  content.innerHTML = '<div class="admin-toolbar"><div><h2>Staff access</h2><p>Assign a business role to a registered account.</p></div></div><div class="admin-intake-note"><b>How to add a staff account</b><p>Have the staff member create a normal customer account first. Find their email below, set a business role, and they can sign in through the same login page. Only the owner can assign roles.</p></div><div class="admin-panel admin-table-wrap"><table class="admin-table"><thead><tr><th>Account</th><th>Role</th><th>Action</th></tr></thead><tbody>' + (rows || '<tr><td colspan="3">' + empty('No accounts have registered yet.') + '</td></tr>') + '</tbody></table></div>';
}async function saveStaffRole(button) {
  const row = button.closest('tr');
  const role = row.querySelector('[data-role-field]')?.value;
  if (!['customer', 'manager', 'sales', 'technician'].includes(role)) return message('Choose a valid staff role.', 'error');
  button.disabled = true;
  const { error } = await state.client.from('profiles').update({ role }).eq('id', button.dataset.staffSave);
  button.disabled = false;
  if (error) return message('Staff role was not updated: ' + error.message, 'error');
  message('Account role updated. The user may need to sign in again for the change to take effect.', 'success');
  await staffAccess($('#admin-content'));
}async function categories(content) {
  await loadCatalog();
  content.innerHTML = '<div class="admin-toolbar"><div><h2>Shop categories</h2><p>Create and maintain catalogue groups.</p></div><button class="admin-button" data-category-add>ï¼ New category</button></div><form id="category-new" class="admin-category-new" hidden><label>Name<input name="name" required></label><label>Description<input name="description"></label><button class="admin-button">Create category</button></form>' +
    (state.categories.length ? '<div class="admin-category-list">' + state.categories.map(item => '<form data-category-form data-id="' + esc(item.id) + '" class="admin-category-card"><label>Name<input name="name" value="' + esc(item.name) + '" required></label><label>Description<textarea name="description">' + esc(item.description || '') + '</textarea></label><label class="admin-check"><input name="is_active" type="checkbox"' + (item.is_active ? ' checked' : '') + '> Visible in catalogue</label><button class="admin-button secondary">Save category</button></form>').join('') + '</div>' : empty('No categories yet.'));
}
async function addCategory(form) {
  const values = Object.fromEntries(new FormData(form).entries());
  const { error } = await state.client.from('categories').insert({ name: values.name.trim(), description: values.description.trim() || null, is_active: true });
  if (error) return message('Category was not created: ' + error.message, 'error');
  message('Category created.', 'success');
  await categories($('#admin-content'));
}
async function saveCategory(form) {
  const values = Object.fromEntries(new FormData(form).entries());
  const { error } = await state.client.from('categories').update({ name: values.name.trim(), description: values.description.trim() || null, is_active: form.elements.is_active.checked }).eq('id', form.dataset.id);
  if (error) return message('Category was not saved: ' + error.message, 'error');
  message('Category saved.', 'success');
  await categories($('#admin-content'));
}
async function settings(content) {
  const { data, error } = await state.client.from('business_settings').select('setting_key,setting_value');
  if (error) throw error;
  state.settings = { ...DEFAULT_BUSINESS_SETTINGS, ...Object.fromEntries((data || []).map(row => [row.setting_key, row.setting_value])) };
  const fields = [['business_name', 'Business name', 'text'], ['call_number', 'Call number', 'tel'], ['whatsapp_number', 'WhatsApp number', 'tel'], ['contact_email', 'Public contact email', 'email'], ['business_address', 'Business address', 'text'], ['currency', 'Currency label', 'text'], ['delivery_fee', 'Default delivery fee', 'number'], ['doorstep_service_fee', 'Doorstep service fee', 'number']];
  content.innerHTML = '<div class="admin-settings-grid"><section class="admin-panel"><h2>Storefront details</h2><p>Saved in Supabase business settings.</p><form id="settings-form" class="admin-form"><div class="admin-form-grid">' + fields.map(field => '<label>' + field[1] + '<input name="' + field[0] + '" type="' + field[2] + '"' + (field[2] === 'number' ? ' min="0" step="0.01"' : '') + ' value="' + esc(state.settings[field[0]] ?? '') + '"></label>').join('') + '</div><p class="admin-footnote">Contact details become visible after applying the safe public-read policy.</p><button class="admin-button">Save settings</button></form></section><section class="admin-panel"><h2>Owner sign-in email</h2><p>Current: <b>' + esc(state.user.email || '') + '</b></p><form id="owner-email-form" class="admin-form"><label>New email<input name="email" type="email" required></label><button class="admin-button secondary">Request email change</button><p class="admin-footnote">Supabase may require confirmation. If a typo blocks confirmation, update the owner under Authentication â Users.</p></form><a class="admin-external-link" href="https://supabase.com/dashboard/project/jbynyzuxqbyohlkglyos/auth/users" target="_blank" rel="noopener">Open Supabase Auth users â</a></section></div>';
}
async function saveSettings(form) {
  const values = Object.fromEntries(new FormData(form).entries());
  for (const key of ['call_number', 'whatsapp_number']) if (values[key] && !normalizeKenyanPhone(values[key])) return message('Enter a valid Kenya mobile number for ' + title(key) + '.', 'error');
  const numeric = ['delivery_fee', 'doorstep_service_fee'];
  for (const key of numeric) if (values[key] && (!Number.isFinite(Number(values[key])) || Number(values[key]) < 0)) return message('Enter a non-negative value for ' + title(key) + '.', 'error');
  const rows = settingKeys.map(key => {
    const value = String(values[key] ?? '').trim();
    return { setting_key: key, setting_value: numeric.includes(key) ? (value ? Number(value) : 0) : value, description: 'Public storefront setting' };
  });
  const { error } = await state.client.from('business_settings').upsert(rows, { onConflict: 'setting_key' });
  if (error) return message('Settings were not saved: ' + error.message, 'error');
  state.settings = { ...state.settings, ...Object.fromEntries(rows.map(row => [row.setting_key, row.setting_value])) };
  message('Business settings saved.', 'success');
}
async function changeOwnerEmail(form) {
  const email = form.elements.email.value.trim();
  if (email.toLowerCase() === String(state.user.email || '').toLowerCase()) return message('Enter a different email address.', 'error');
  const { error } = await state.client.auth.updateUser({ email });
  if (error) return message('Supabase did not accept the request: ' + error.message, 'error');
  message('Email change requested. Follow Supabaseâs confirmation instructions.', 'success');
  form.reset();
}
function scheduleLiveRefresh(table) {
  const views = {
    orders: ['overview', 'orders'], order_items: ['overview', 'orders'], payments: ['overview', 'orders'],
    doorstep_bookings: ['overview', 'doorstep'], doorstep_booking_updates: ['overview', 'doorstep'],
    repairs: ['overview', 'repairs'], repair_updates: ['overview', 'repairs'],
    products: ['overview', 'products', 'inventory'], stock_movements: ['inventory'],
    categories: ['categories', 'products'], business_settings: ['settings']
  };
  if (!views[table]?.includes(state.tab)) return;
  clearTimeout(state.refreshTimer);
  state.refreshTimer = setTimeout(() => openTab(state.tab), 350);
}
function subscribeAdminUpdates() {
  state.liveChannel = state.client.channel('mh-phones-admin-live')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => scheduleLiveRefresh('orders'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'order_items' }, () => scheduleLiveRefresh('order_items'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'payments' }, () => scheduleLiveRefresh('payments'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'doorstep_bookings' }, () => scheduleLiveRefresh('doorstep_bookings'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'doorstep_booking_updates' }, () => scheduleLiveRefresh('doorstep_booking_updates'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'repairs' }, () => scheduleLiveRefresh('repairs'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'repair_updates' }, () => scheduleLiveRefresh('repair_updates'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'products' }, () => scheduleLiveRefresh('products'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'stock_movements' }, () => scheduleLiveRefresh('stock_movements'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'categories' }, () => scheduleLiveRefresh('categories'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'business_settings' }, () => scheduleLiveRefresh('business_settings'))
    .subscribe((status) => {
      const topbar = document.querySelector('.admin-topbar span');
      if (!topbar) return;
      topbar.textContent = status === 'SUBSCRIBED' ? title(state.role) + ' workspace · Live updates on' : title(state.role) + ' workspace';
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') console.warn('Live dashboard updates are unavailable:', status);
    });
}
async function init() {
  const access = await requireAdmin();
  if (!access.ok) {
    if (access.reason === 'signed_out') { location.href = 'login.html'; return; }
    root.innerHTML = '<section class="admin-access-error"><h1>Staff access required</h1><p>Sign in with a confirmed account that has an approved business role.</p><a class="admin-button" href="login.html">Staff sign in</a></section>';
    return;
  }
  state.client = access.client;
  state.user = access.user;
  state.role = access.role;
  state.tab = tabsForRole()[0]?.[0] || 'orders';
  shell();
  await openTab(state.tab);
  subscribeAdminUpdates();
}
init().catch(error => { root.innerHTML = '<section class="admin-access-error"><h1>Dashboard could not load</h1><p>' + esc(error.message || 'Please refresh.') + '</p></section>'; });
