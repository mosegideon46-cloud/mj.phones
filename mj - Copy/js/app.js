import { $, $$, escapeHtml, money, readStore, writeStore, formData, showToast, setBusy, whatsappLink } from './utils.js';
import { getProducts, getCategories, productCard, productImage } from './catalog.js';
import { getCart, cartCount, cartSubtotal, addToCart, updateQuantity, removeFromCart, clearCart, renderCart } from './cart.js';
import { getSupabase, hasSupabaseConfig } from './supabase.js';
import { signIn, registerCustomer, requestPasswordReset, currentUser, requireAdmin, signOut } from './auth.js';
import { saveServiceRequest, submitOrder, trackRequest } from './services.js';
import { DEFAULT_BUSINESS_SETTINGS, contactLinks, buildOrderMessage, buildServiceRequestMessage, loadBusinessSettings } from './settings.js';


let products = [];
let categories = [];
let businessSettings = { ...DEFAULT_BUSINESS_SETTINGS };
const page = document.body.dataset.page;
const siteHref = path => (location.pathname.includes('/customer/') || location.pathname.includes('/admin/')) ? `../${path}` : path;

function header() {
  const active=page==='home'?'home':page==='shop'?'shop':'';
  $('#site-header').innerHTML=`<header class="header"><div class="header-main"><div class="wrap masthead"><a class="brand" href="${siteHref('index.html')}" aria-label="MJ Phones home"><span class="brand-icon">MJ</span><span class="brand-title"><b>MJ PHONES</b><small>AND ACCESSORIES</small></span></a><form id="catalog-search" class="site-search" role="search"><input name="q" type="search" placeholder="Search phones, accessories and more…" aria-label="Search products"><button aria-label="Search" type="submit"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"></circle><path d="m16 16 5 5"></path></svg></button></form><a class="account-link" href="${siteHref('sign-in.html')}"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.6"></circle><path d="M4.8 21a7.2 7.2 0 0 1 14.4 0"></path></svg><span><small>Welcome</small><b>My Account</b></span></a><a class="cart-link" href="${siteHref('cart.html')}" aria-label="Shopping cart"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h8.9a2 2 0 0 0 1.9-1.4L22 9H6"></path><circle cx="10" cy="21" r="1"></circle><circle cx="19" cy="21" r="1"></circle></svg><span id="cart-count">${cartCount()}</span></a></div></div><div class="secondary-bar"><div class="wrap secondary-inner"><button class="menu" aria-label="Toggle navigation" aria-expanded="false">☰</button><nav class="links"><a class="${active==='home'?'active':''}" href="${siteHref('index.html')}">Home</a><a class="${active==='shop'?'active':''}" href="${siteHref('shop.html')}">Shop all</a><a href="${siteHref('phones.html')}">Smartphones</a><a href="${siteHref('accessories.html')}">Accessories</a><a href="${siteHref('electronics.html')}">Electronics</a><a href="${siteHref('repairs.html')}">Phone repairs</a><a href="${siteHref('doorstep.html')}">Doorstep service</a></nav><a class="contact-link" href="${siteHref('contact.html')}">Contact us <span>↗</span></a></div></div></header>`;
  $('.menu').onclick=event=>{const open=$('.links').classList.toggle('open');event.currentTarget.setAttribute('aria-expanded',String(open));};
  $('#catalog-search').onsubmit=event=>{event.preventDefault();const query=new FormData(event.currentTarget).get('q').trim();location.href=`${siteHref('shop.html')}?q=${encodeURIComponent(query)}`;};
  window.addEventListener('mj:cart-change',()=>{const count=$('#cart-count');if(count)count.textContent=cartCount();});
}
function footer() { const links=contactLinks(businessSettings); $('#site-footer').innerHTML=`<footer class="footer"><div class="wrap footer-main"><div><a class="brand" href="${siteHref('index.html')}"><span class="brand-mark">mj<i>.</i></span><span class="brand-copy">PHONES & ACCESSORIES</span></a><p>Good tech, made simple.<br>Good people, always.</p></div><div class="footer-col"><b>EXPLORE</b><a href="${siteHref('shop.html')}">Shop all</a><a href="${siteHref('repairs.html')}">Phone repairs</a><a href="${siteHref('doorstep.html')}">Doorstep service</a></div><div class="footer-col"><b>HERE TO HELP</b><a href="${siteHref('track-order.html')}">Track a request</a><a href="${siteHref('customer/login.html')}">Customer sign in</a><a href="${siteHref('admin/login.html')}">Staff sign in</a>${links.callHref?`<a href="${links.callHref}">Call ${businessSettings.call_number}</a>`:''}${links.whatsappHref?`<a href="${links.whatsappHref}" target="_blank" rel="noopener">WhatsApp ${businessSettings.whatsapp_number}</a>`:''}</div></div><div class="wrap footer-bottom"><span>© ${new Date().getFullYear()} MJ Phones & Accessories</span><span>Made with care in Kenya ✳</span></div></footer>`; }function pageHero(title, text) { return `<section class="page-hero"><div class="wrap"><span class="eyebrow">MJ PHONES & ACCESSORIES</span><h1>${title}</h1><p>${text}</p></div></section>`; }
function homeView() {
  const categoryCards=categories.slice(0,3).map((category,index)=>`<a class="category" href="shop.html?category=${encodeURIComponent(category.id)}"><div class="category-art">${['▯','◖ ◗','✳'][index%3]}</div><div><small>EXPLORE CATEGORY</small><h3>${escapeHtml(category.name)} ↗</h3></div></a>`).join('');
  const featured=products.slice(0,4);
  $('#app').innerHTML=`<section class="hero-blue"><div class="wrap hero-blue-inner"><div class="hero-copy"><span class="hero-eyebrow"><i></i> YOUR TECHNOLOGY PARTNER</span><h1>Everything tech.<br><span>All in one place.</span></h1><p>Discover smartphones, quality accessories and electronics. When your device needs attention, count on our professional repair services — at our shop or at your doorstep.</p><div class="buttons"><a class="button hero-primary" href="shop.html">Explore products <span>→</span></a><a class="button hero-secondary" href="repairs.html">Book a repair</a></div></div><div class="hero-visual" aria-hidden="true"><div class="visual-orbit orbit-one"></div><div class="visual-orbit orbit-two"></div><div class="mock-phone phone-rear"><div class="camera-block"><i></i><i></i><i></i></div></div><div class="mock-phone phone-main"><div class="phone-notch"></div><div class="phone-time">09:41</div><div class="phone-caption">Technology, made simple</div><div class="screen-glow"></div><div class="phone-apps"><i></i><i></i><i></i><i></i></div></div><div class="hero-badge smart-badge"><span>✦</span><div><b>Smart choices</b><small>For everyday living</small></div></div><div class="hero-badge repair-badge"><span>✓</span><div><b>Need a repair?</b><small>We’ve got you covered.</small></div></div></div></div></section><section class="trust"><div class="wrap"><span>✓ Helpful advice</span><span>✓ Quality checked</span><span>✓ Local service</span><span>✓ Clear confirmations</span></div></section><section class="section"><div class="wrap"><div class="section-head"><div><span class="eyebrow">SHOP YOUR WAY</span><h2>Find the right fit.</h2></div><a class="text-link" href="shop.html">Shop all ↗</a></div><div class="category-grid">${categoryCards||'<div class="notice">Categories will appear here as they are added to the catalogue.</div>'}</div></div></section><section class="section featured-section"><div class="wrap"><div class="section-head"><div><span class="eyebrow">THE CURRENT LINEUP</span><h2>Popular right now.</h2></div><a class="text-link" href="shop.html">View all products ↗</a></div><div class="product-grid">${featured.length?featured.map(productCard).join(''):'<div class="notice">Products will appear here when they are published in the live catalogue.</div>'}</div></div></section><section class="band"><div class="wrap band-inner"><div class="band-art">✳</div><div><span class="eyebrow">HERE WHEN YOU NEED US</span><h2>Keep your tech<br>feeling like new.</h2><p>From expert phone repairs to convenient doorstep service, we’ll help you find the right next step.</p><div class="buttons"><a class="button light" href="repairs.html">Book a repair ↗</a><a class="text-link" href="doorstep.html">Doorstep service</a></div></div></div></section>`;
}
function shopView() {
  const filters=[{id:'all',name:'All'},...categories.map(category=>({id:category.id,name:category.name}))];
  $('#app').innerHTML=`${pageHero('Find something good','Phones, useful accessories and electronics for everyday life.')}<section class="wrap page-content"><div class="toolbar"><div class="filters">${filters.map((item,index)=>`<button class="filter ${index===0?'active':''}" data-filter="${escapeHtml(item.id)}">${escapeHtml(item.name)}</button>`).join('')}</div><input id="search" class="search" type="search" placeholder="Search products…" aria-label="Search products"></div><div id="catalog-message"></div><div id="shop-grid" class="product-grid"></div></section>`;
  const searchParams=new URLSearchParams(location.search),requested=searchParams.get('category')||document.body.dataset.category||'all';
  const found=categories.find(item=>item.id===requested||item.name.toLowerCase()===requested.toLowerCase()); let categoryId=found?.id||'all',query=(searchParams.get('q')||'').trim().toLowerCase();$('#search').value=searchParams.get('q')||'';
  const draw=()=>{ document.querySelectorAll('.filter').forEach(button=>button.classList.toggle('active',button.dataset.filter===categoryId)); const list=products.filter(product=>(categoryId==='all'||product.category_id===categoryId)&&`${product.name} ${product.brand||''} ${product.model||''} ${product.category||''} ${product.description||''}`.toLowerCase().includes(query)); $('#shop-grid').innerHTML=list.length?list.map(productCard).join(''):'<div class="notice">No active products are published in this category yet.</div>'; $('#catalog-message').innerHTML=hasSupabaseConfig()?'':'<div class="notice">Supabase is not configured, so the live catalogue is unavailable.</div>'; };
  document.querySelectorAll('.filter').forEach(button=>button.onclick=()=>{categoryId=button.dataset.filter;draw();}); $('#search').oninput=event=>{query=event.target.value.trim().toLowerCase();draw();}; draw();
}
function productView() {
  const id=new URLSearchParams(location.search).get('id'), product=products.find(row=>row.id===id);
  if(!product){$('#app').innerHTML=`${pageHero('Product unavailable','This product may have been removed or is not currently published.')}<section class="wrap page-content"><a class="button dark" href="shop.html">Browse products →</a></section>`;return;}
  const inStock=Number(product.stock_quantity)>0;
  $('#app').innerHTML=`${pageHero(escapeHtml(product.name),escapeHtml(product.description||''))}<section class="wrap page-content"><div class="layout"><div>${productImage(product)}</div><aside class="card"><small>${escapeHtml(String(product.category||'OTHER').toUpperCase())}</small><h2>${escapeHtml(product.name)}</h2><p class="hint">${escapeHtml([product.brand,product.model].filter(Boolean).join(' · '))}</p><p>${escapeHtml(product.description||'')}</p><h2>${money(product.price)}</h2><p class="hint">${inStock?`${Number(product.stock_quantity)} available`:'Currently out of stock'}. Availability and delivery timing are confirmed with you.</p><button class="button dark" data-add="${escapeHtml(product.id)}" ${inStock?'':'disabled'}>Add to bag ＋</button></aside></div></section>`;
}
function cartView() { $('#app').innerHTML=`${pageHero('Your bag',getCart().length?'A quick look at the good things you picked.':'Your bag is ready when you are.')}<section class="wrap page-content" id="cart-content">${renderCart(products)}</section>`; }
function checkoutView() {
  if (!getCart().length) {
    $('#app').innerHTML = `${pageHero('Your bag is empty', 'Add something to your bag before checkout.')}<section class="wrap page-content"><a class="button dark" href="shop.html">Shop products →</a></section>`;
    return;
  }
  const subtotal = cartSubtotal(products);
  $('#app').innerHTML = `${pageHero('Checkout', 'Send your details and we’ll confirm availability, delivery and payment options.')}<section class="wrap page-content"><div class="layout"><form id="checkout-form" class="card"><h2>Contact and delivery</h2><div class="form-grid">${field('Full name', 'customer_name')}${field('Phone number', 'customer_phone', 'tel')}${field('Email address (optional)', 'customer_email', 'email', false)}<div class="field"><label for="delivery_method">Delivery method</label><select id="delivery_method" name="delivery_method"><option value="delivery">Delivery</option><option value="pickup">Store pickup</option></select></div><div class="field wide"><label for="delivery_address">Delivery address or landmark</label><textarea id="delivery_address" name="delivery_address" required></textarea></div><div class="field wide"><label for="notes">Order notes</label><textarea id="notes" name="notes"></textarea></div></div><button class="button dark" type="submit">Place order request →</button><p class="hint">No payment is taken here. The server checks current product prices, stock and delivery fee before saving.</p></form><aside class="card"><h2>Order summary</h2><div class="totals"><div><span>Items (${cartCount()})</span><b>${money(subtotal)}</b></div><div><span>Delivery</span><span>Calculated on submission</span></div><div class="grand"><span>Items subtotal</span><b>${money(subtotal)}</b></div></div></aside></div></section>`;
  const form = $('#checkout-form');
  const method = $('#delivery_method', form);
  const address = $('#delivery_address', form);
  const updateAddressRequirement = () => { address.required = method.value === 'delivery'; };
  method.addEventListener('change', updateAddressRequirement);
  updateAddressRequirement();

  form.onsubmit = async event => {
    event.preventDefault();
    const cart = getCart();
    const customer = formData(form);
    setBusy(form, true, 'Saving order…');
    const order = await submitOrder(customer, cart);
    setBusy(form, false);

    const fallbackItems = cart.map(cartItem => {
      const product = products.find(item => item.id === cartItem.productId);
      const unitPrice = Number(product?.price) || 0;
      return {
        product_id: cartItem.productId,
        name: product?.name || 'Product',
        product_name: product?.name || 'Product',
        quantity: Number(cartItem.quantity) || 0,
        unit_price: unitPrice,
        line_total: unitPrice * (Number(cartItem.quantity) || 0)
      };
    });
    const fallbackSubtotal = fallbackItems.reduce((sum, item) => sum + item.line_total, 0);
    const messageOrder = order.delivered ? order : {
      ...order,
      ...customer,
      items: fallbackItems,
      subtotal: fallbackSubtotal,
      delivery_fee: 0,
      total_amount: fallbackSubtotal,
      database_saved: false
    };
    const wa = whatsappLink(
      businessSettings.whatsapp_number,
      buildOrderMessage(messageOrder, businessSettings)
    );
    if (order.delivered) clearCart();

    $('#app').innerHTML = `${pageHero(order.delivered ? 'Order saved' : 'Online checkout unavailable', order.delivered ? 'Your order is recorded. WhatsApp is opening so you can notify our team.' : 'Your online order was not saved. You can still send the details directly on WhatsApp.')}<section class="wrap"><div class="success"><div class="success-mark">${order.delivered ? '✓' : '!'}</div><h2>${order.delivered ? 'Review and send your order in WhatsApp.' : 'Send your order request on WhatsApp.'}</h2>${order.delivered ? `<p>Order reference <b>${escapeHtml(order.order_number)}</b> · Status: ${escapeHtml(order.status || 'pending')}</p><p><b>Total: ${money(order.total_amount)}</b> (items ${money(order.subtotal)} + delivery ${money(order.delivery_fee)})</p><p>WhatsApp will open with your item prices and order details. Review the message and tap <b>Send</b> so MJ Phones receives the notification.</p>` : `<p>${escapeHtml(order.error || 'The website could not save this order. The prices below use the catalogue currently shown and may need confirmation.')}</p><p>This fallback message does not create an order in the admin dashboard. Ask the team to confirm the products and prices.</p>`}${wa ? `<a id="order-whatsapp" class="button dark" href="${wa}">Continue on WhatsApp ↗</a>` : ''} ${contactLinks(businessSettings).callHref ? `<a class="button outline" href="${contactLinks(businessSettings).callHref}">Call the business</a>` : ''}<p class="hint">${order.delivered ? 'The order is in the admin dashboard even if you close WhatsApp. It will notify the business after you tap Send.' : 'If WhatsApp is unavailable, contact MJ Phones by phone.'}</p></div></section>`;

    if (order.delivered && wa) {
      window.setTimeout(() => window.location.assign(wa), 900);
    }
  };
}
function field(label,name,type='text',required=true){return `<div class="field"><label for="${name}">${label}${required?' *':''}</label><input id="${name}" name="${name}" type="${type}" ${required?'required':''}></div>`;}
function serviceView(kind) {
  const repair = kind === 'repair';
  const fields = repair
    ? `<div class="form-grid">${field('Your name', 'customer_name')}${field('Phone number', 'customer_phone', 'tel')}${field('Email address (optional)', 'customer_email', 'email', false)}<div class="field"><label for="device_type">Device type</label><select id="device_type" name="device_type" required><option value="">Choose a device</option><option>Phone</option><option>Tablet</option><option>Laptop</option><option>Other</option></select></div>${field('Brand', 'device_brand')}${field('Model (optional)', 'device_model', 'text', false)}${field('Serial number (optional)', 'device_serial_number', 'text', false)}<div class="field"><label for="device_condition">Device condition</label><select id="device_condition" name="device_condition"><option value="">Choose if known</option><option>Working with issue</option><option>Screen damaged</option><option>Water damaged</option><option>Does not power on</option><option>Other</option></select></div><div class="field wide"><label for="reported_problem">What is wrong with the device?</label><textarea id="reported_problem" name="reported_problem" required></textarea></div></div>`
    : `<div class="form-grid">${field('Your name', 'customer_name')}${field('Phone number', 'customer_phone', 'tel')}${field('Email address (optional)', 'customer_email', 'email', false)}${field('Device brand', 'device_brand')}${field('Device model', 'device_model')}${field('County', 'county')}${field('Town', 'town')}${field('Area / estate', 'area')}${field('Preferred date', 'appointment_date', 'date')}${field('Preferred time', 'appointment_time', 'time')}<div class="field wide"><label for="reported_problem">What help do you need?</label><textarea id="reported_problem" name="reported_problem" required></textarea></div><div class="field wide"><label for="physical_address">Physical address or landmark</label><textarea id="physical_address" name="physical_address" required></textarea></div><div class="field wide"><label for="directions">Directions (optional)</label><textarea id="directions" name="directions"></textarea></div><div class="field wide"><label for="customer_notes">Anything else we should know?</label><textarea id="customer_notes" name="customer_notes"></textarea></div></div>`;
  $('#app').innerHTML = `${pageHero(repair ? 'Phone repairs' : 'Doorstep service', repair ? 'Tell us what happened. We’ll help you understand the best next step.' : 'Request doorstep service and we’ll confirm what is available in your area.')}<section class="wrap page-content"><div class="layout"><form id="service-form" class="card"><h2>${repair ? 'Tell us about your device' : 'Where should we meet you?'}</h2>${fields}<button class="button dark" type="submit">Send request ↗</button><p class="hint">We’ll confirm timing and any costs with you before work begins.</p></form><aside class="card"><h2>What happens next?</h2><div class="notice">We’ll review your request and contact you to confirm details, availability and estimate.</div></aside></div></section>`;
  $('#service-form').onsubmit = async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = formData(form);
    setBusy(form, true, 'Saving request…');
    const result = await saveServiceRequest(kind, values);
    setBusy(form, false);
    const request = { ...values, ...result, delivered: result.delivered };
    const wa = whatsappLink(
      businessSettings.whatsapp_number,
      buildServiceRequestMessage(request, kind, businessSettings)
    );
    const reference = result.repair_number || result.booking_number || result.id;
    $('#app').innerHTML = `${pageHero(result.delivered ? 'Request saved' : 'Request not saved online', result.delivered ? 'Your request is recorded. WhatsApp is opening so you can notify our team.' : 'The website could not save your request. You can still send the details directly.')}<section class="wrap"><div class="success"><div class="success-mark">${result.delivered ? '✓' : '!'}</div><h2>${result.delivered ? 'Review and send your request in WhatsApp.' : 'Contact MJ Phones to confirm your request.'}</h2>${result.delivered ? `<p>Reference <b>${escapeHtml(reference)}</b>. The request appears in the admin service queue.</p><p>WhatsApp will open with your details. Review the message and tap <b>Send</b> so MJ Phones receives the notification.</p>` : `<p>${escapeHtml(result.error || 'No request was saved in the admin dashboard.')}</p><p>Your request details are still in this browser. Send them using WhatsApp or call us.</p>`}${wa ? `<a class="button dark" href="${wa}">Continue on WhatsApp ↗</a>` : ''} ${contactLinks(businessSettings).callHref ? `<a class="button outline" href="${contactLinks(businessSettings).callHref}">Call the business</a>` : ''}</div></section>`;
    if (result.delivered && wa) window.setTimeout(() => window.location.assign(wa), 900);
  };
}
function trackView(){
  const ref=new URLSearchParams(location.search).get('ref')||'';
  $('#app').innerHTML=`${pageHero('Track a request','Enter the reference and the same phone number used when you submitted it.')}<section class="wrap page-content"><form id="track-form" class="card" style="max-width:600px"><div class="field"><label for="reference">Request reference</label><input id="reference" name="reference" required value="${escapeHtml(ref)}" placeholder="MJ-12345678"></div><div class="field"><label for="track-phone">Phone number used for the request</label><input id="track-phone" name="phone" type="tel" autocomplete="tel" required placeholder="07… or +254…"></div><button class="button dark" type="submit">Look up request →</button><div id="track-result" aria-live="polite"></div></form></section>`;
  $('#track-form').onsubmit=async event=>{
    event.preventDefault();
    const form=event.currentTarget,values=formData(form),target=$('#track-result');
    setBusy(form,true,'Looking up…');
    target.innerHTML='<div class="notice">Checking the request details…</div>';
    const result=await trackRequest(values.reference.trim().toUpperCase(),values.phone.trim());
    setBusy(form,false);
    if(result.error){target.innerHTML=`<div class="notice">${escapeHtml(result.error)}</div>`;return;}
    const row=result.request,when=row.created_at?new Date(row.created_at).toLocaleString('en-KE',{dateStyle:'medium',timeStyle:'short'}):'';
    const updates=(row.updates||[]).map(update=>`<div class="notice"><b>${escapeHtml(update.to_status||update.status||'Update')}</b> · ${escapeHtml(update.update_message||'')}<br><small>${escapeHtml(new Date(update.created_at).toLocaleString('en-KE',{dateStyle:'medium',timeStyle:'short'}))}</small></div>`).join('');
    const items=(row.items||[]).map(item=>`<li>${escapeHtml(item.product_name)} × ${Number(item.quantity)} <span>${money(item.line_total)}</span></li>`).join('');
    const extra=row.type==='order'?`<p>Total: <b>${money(row.total_amount)}</b></p>${items?`<ul class="admin-item-list">${items}</ul>`:''}`:row.type==='doorstep'?`<p>${escapeHtml(row.device||'')} · Appointment: ${escapeHtml(row.appointment_date||'To confirm')} ${escapeHtml(String(row.appointment_time||'').slice(0,5))}</p><p>Service fee: ${money(row.service_fee)}</p>${updates}`:`<p>${escapeHtml(row.device||'')}</p>${updates}`;
    target.innerHTML=`<div class="notice"><b>${escapeHtml(row.type)} · ${escapeHtml(row.status)}</b><br>Reference ${escapeHtml(row.reference)}${when?` · submitted ${escapeHtml(when)}`:''}${extra}</div>`;
  };
}function signinView(isAdmin=false){
  $('#app').innerHTML=`${pageHero(isAdmin?'Staff sign in':'Welcome back',isAdmin?'Use the same sign-in form. Supabase verifies the account email and saved role before staff access is allowed.':'Sign in to your MJ Phones account.')}<section class="wrap page-content"><form id="signin-form" class="card" style="max-width:500px">${field('Email address','email','email')}${field('Password','password','password')}<button class="button dark" type="submit">Sign in →</button><button class="text-link" type="button" id="reset-password">Send password reset email</button><div id="signin-message"></div></form></section>`;
  $('#reset-password').onclick=async()=>{const email=$('#signin-form').elements.email.value.trim();if(!email){$('#signin-message').innerHTML='<div class="notice">Enter your email address above first.</div>';return;}const {error}=await requestPasswordReset(email);$('#signin-message').innerHTML=`<div class="notice">${error?escapeHtml(error.message):'If this account exists, Supabase will send a password reset email.'}</div>`;};
  $('#signin-form').onsubmit=async event=>{event.preventDefault();const form=event.currentTarget;setBusy(form,true,'Checking…');const values=formData(form),result=await signIn(values.email,values.password);if(result.error){setBusy(form,false);$('#signin-message').innerHTML=`<div class="notice">${escapeHtml(result.error.message)}</div>`;return;}const access=await requireAdmin();if(access.ok){location.href=siteHref('admin/dashboard.html');return;}if(access.reason==='not_admin'&&!isAdmin){location.href=siteHref('account.html');return;}await signOut();setBusy(form,false);const messages={not_admin:'This account is not approved for staff access.',staff_access_not_configured:'Your Supabase staff role is recognized, but current RLS policies do not grant dashboard access.',email_not_confirmed:'Confirm this account email before staff access can be granted.',role_unavailable:'Supabase could not verify the account role.'};$('#signin-message').innerHTML=`<div class="notice">${messages[access.reason]||'Unable to verify staff access. Please try again.'}</div>`;};
}
function registerView(){ $('#app').innerHTML=`${pageHero('Create your account','Use a customer account to keep your orders and service requests together.')}<section class="wrap page-content"><form id="register-form" class="card" style="max-width:520px">${field('Full name','name')}${field('Email address','email','email')}${field('Password (at least 8 characters)','password','password')}<button class="button dark">Create customer account →</button><p class="hint">Already registered? <a href="${siteHref('customer/login.html')}"><u>Sign in</u></a>.</p><div id="register-message"></div></form></section>`;$('#register-form').onsubmit=async event=>{event.preventDefault();const form=event.currentTarget,d=formData(form);if(d.password.length<8){$('#register-message').innerHTML='<div class="notice">Choose a password with at least 8 characters.</div>';return;}setBusy(form,true,'Creating…');const {data,error}=await registerCustomer(d.email,d.password,d.name);setBusy(form,false);$('#register-message').innerHTML=error?`<div class="notice">${escapeHtml(error.message)}</div>`:`<div class="notice">Account request submitted. ${data.session?'Your account is ready.':'Check your email to confirm your address before signing in.'}</div>`;}; }
function aboutView(){ $('#app').innerHTML=`${pageHero('Good tech. Good people.','MJ Phones and Accessories is building a helpful place to shop for phones, accessories and electronics.')}<section class="wrap page-content"><div class="card"><h2>Here to make tech shopping simpler.</h2><p class="hint">Browse the published catalogue or send a repair and doorstep service request. Product availability and service details are confirmed with you before an order or booking is accepted.</p><a class="button dark" href="shop.html">Browse products →</a></div></section>`; }
function contactView(){const links=contactLinks(businessSettings);$('#app').innerHTML=`${pageHero('How can we help?','Reach MJ Phones directly or send a repair or doorstep request.')}<section class="wrap page-content"><div class="layout"><div class="card"><h2>Talk to the team</h2><p class="hint">Call or WhatsApp MJ Phones using the current contact details below.</p>${links.callHref?`<p><a class="button dark" href="${links.callHref}">Call ${escapeHtml(businessSettings.call_number)}</a></p>`:''}${links.whatsappHref?`<p><a class="button light" href="${links.whatsappHref}" target="_blank" rel="noopener">WhatsApp ${escapeHtml(businessSettings.whatsapp_number)}</a></p>`:''}</div><aside class="card"><h2>Service requests</h2><a class="text-link" href="repairs.html">Send a repair request →</a><br><br><a class="text-link" href="doorstep.html">Request doorstep service →</a></aside></div></section>`; }async function accountView(){
  const user=await currentUser();if(!user){location.href=siteHref('customer/login.html');return;}
  $('#app').innerHTML=`${pageHero('Your account',`Signed in as ${escapeHtml(user.email)}`)}<section class="wrap page-content"><div class="card"><h2>Order and service history</h2><div id="customer-history"><div class="notice">Loading your records…</div></div><button id="signout" class="button outline">Sign out</button></div></section>`;
  $('#signout').onclick=async()=>{await signOut();location.href=siteHref('index.html');};
  const client=await getSupabase(),history=$('#customer-history');const {data:customer,error}=await client.from('customers').select('id,full_name').eq('user_id',user.id).maybeSingle();
  if(error||!customer){history.innerHTML='<div class="notice">No customer record is linked to this account yet.</div>';return;}
  const [orders,repairs,bookings]=await Promise.all([
    client.from('orders').select('id,order_number,status,total_amount,created_at').eq('customer_id',customer.id).order('created_at',{ascending:false}).limit(10),
    client.from('repairs').select('id,repair_number,status,device_brand,device_model,created_at').eq('customer_id',customer.id).order('created_at',{ascending:false}).limit(10),
    client.from('doorstep_bookings').select('id,booking_number,status,device_brand,device_model,appointment_date,created_at').eq('customer_id',customer.id).order('created_at',{ascending:false}).limit(10)
  ]);
  const rows=[...(orders.data||[]).map(row=>({...row,reference:row.order_number||row.id,type:'Order',detail:money(row.total_amount)})),...(repairs.data||[]).map(row=>({...row,reference:row.repair_number||row.id,type:'Repair',detail:[row.device_brand,row.device_model].filter(Boolean).join(' ')})),...(bookings.data||[]).map(row=>({...row,reference:row.booking_number||row.id,type:'Doorstep booking',detail:[row.device_brand,row.device_model,row.appointment_date].filter(Boolean).join(' · ')}))].sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
  history.innerHTML=rows.length?rows.map(row=>`<div class="notice"><b>${escapeHtml(row.type)}</b> · ${escapeHtml(row.status)}<br>${escapeHtml(row.reference)} ${row.detail?`· ${escapeHtml(row.detail)}`:''}</div>`).join(''):'<div class="notice">No orders or service records found for this account.</div>';
}
async function adminView() {
  if(!hasSupabaseConfig()){signinView(true);return;}
  const access=await requireAdmin();
  if(!access.ok){
    if(access.reason==='signed_out'){signinView(true);return;}
    const message=access.reason==='not_admin'?'This account is not approved for staff access.':access.reason==='email_not_confirmed'?'Confirm this account email before staff access is granted.':access.reason==='staff_access_not_configured'?'This staff role is recognized, but the current RLS policies do not grant it dashboard access.':'Supabase could not verify the profile role.';
    $('#app').innerHTML=`${pageHero('Staff access unavailable','This account could not be approved for the staff workspace.')}<section class="wrap page-content"><div class="card"><div class="notice">${message}</div><button class="button outline" id="signout">Sign out</button></div></section>`;
    $('#signout').onclick=async()=>{await signOut();location.href='index.html';};return;
  }
  const [ordersResult,repairsResult,bookingsResult]=await Promise.all([
    access.client.from('orders').select('id,order_number,status,customer_name,customer_phone,total_amount,created_at').order('created_at',{ascending:false}).limit(20),
    access.client.from('repairs').select('id,repair_number,status,customer_name,customer_phone,device_brand,device_model,created_at').order('created_at',{ascending:false}).limit(20),
    access.client.from('doorstep_bookings').select('id,booking_number,status,customer_name,customer_phone,device_brand,device_model,appointment_date,created_at').order('created_at',{ascending:false}).limit(20)
  ]);
  const rows=(items,ref,detail)=>items?.length?items.map(row=>`<div class="notice"><b>${escapeHtml(row[ref]||row.id)}</b> · ${escapeHtml(row.status)}<br>${escapeHtml(row.customer_name||'')}${detail(row)?` · ${escapeHtml(detail(row))}`:''}</div>`).join(''):'<div class="notice">No records found.</div>';
  $('#app').innerHTML=`${pageHero('Staff workspace',`Signed in as approved administrator ${escapeHtml(access.user.email)}`)}<section class="wrap page-content"><div class="layout"><div class="card"><h2>Recent orders</h2>${ordersResult.error?'<div class="notice">Orders are not readable under this account’s current policies.</div>':rows(ordersResult.data,'order_number',row=>money(row.total_amount))}<h2>Repairs</h2>${repairsResult.error?'<div class="notice">Repairs are not readable under this account’s current policies.</div>':rows(repairsResult.data,'repair_number',row=>[row.device_brand,row.device_model].filter(Boolean).join(' '))}</div><aside class="card"><h2>Doorstep bookings</h2>${bookingsResult.error?'<div class="notice">Bookings are not readable under this account’s current policies.</div>':rows(bookingsResult.data,'booking_number',row=>row.appointment_date||'')}<button id="signout" class="button outline">Sign out</button></aside></div></section>`;
  $('#signout').onclick=async()=>{await signOut();location.href='index.html';};
}
function bindActions(){document.body.addEventListener('click',event=>{const add=event.target.closest('[data-add]');if(add){const product=products.find(row=>row.id===add.dataset.add),inCart=getCart().find(row=>row.productId===add.dataset.add)?.quantity||0;if(!product||inCart>=Number(product.stock_quantity)){showToast('No more stock is available');return;}addToCart(add.dataset.add);return;}const qty=event.target.closest('[data-qty]');if(qty){const product=products.find(row=>row.id===qty.dataset.qty),inCart=getCart().find(row=>row.productId===qty.dataset.qty)?.quantity||0,delta=Number(qty.dataset.delta);if(delta>0&&(!product||inCart>=Number(product.stock_quantity)))return;updateQuantity(qty.dataset.qty,delta);cartView();return;}const remove=event.target.closest('[data-remove]');if(remove){removeFromCart(remove.dataset.remove);cartView();}});}
let catalogRefreshTimer;
function scheduleCatalogRefresh(){
  clearTimeout(catalogRefreshTimer);
  catalogRefreshTimer=setTimeout(async()=>{
    categories=await getCategories();
    products=await getProducts(categories);
    if(page==='home')homeView();
    else if(page==='shop')shopView();
    else if(page==='product')productView();
    else if(page==='cart')cartView();
  },350);
}
async function watchCatalogChanges(){
  if(!['home','shop','product','cart'].includes(page))return;
  const client=await getSupabase();
  if(!client)return;
  client.channel('mj-phones-storefront-catalogue')
    .on('postgres_changes',{event:'*',schema:'public',table:'products'},scheduleCatalogRefresh)
    .on('postgres_changes',{event:'*',schema:'public',table:'categories'},scheduleCatalogRefresh)
    .subscribe(status=>{if(status==='CHANNEL_ERROR'||status==='TIMED_OUT')console.warn('Live catalogue updates are unavailable:',status);});
}
async function init(){businessSettings=await loadBusinessSettings();header();footer();bindActions();categories=await getCategories();products=await getProducts(categories);switch(page){case'home':homeView();break;case'shop':shopView();break;case'product':productView();break;case'cart':cartView();break;case'checkout':checkoutView();break;case'repairs':serviceView('repair');break;case'doorstep':serviceView('doorstep');break;case'track':trackView();break;case'signin':signinView(false);break;case'register':registerView();break;case'account':await accountView();break;case'admin':await adminView();break;case'about':aboutView();break;case'contact':contactView();break;default:homeView();}await watchCatalogChanges();}
init().catch(error=>{console.error(error);$('#app').innerHTML='<section class="wrap page-content"><div class="notice">This page could not load. Refresh to try again.</div></section>';});














