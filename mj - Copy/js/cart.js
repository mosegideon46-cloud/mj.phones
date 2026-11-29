import { readStore, writeStore, money, escapeHtml, showToast } from './utils.js';
import { demoProducts } from './catalog.js';

const KEY = 'mj:v2:cart';
export const getCart = () => readStore(KEY, []);
export function cartCount() { return getCart().reduce((sum, item) => sum + Number(item.quantity || 0), 0); }
export function cartSubtotal(products = demoProducts) {
  return getCart().reduce((sum, item) => sum + (Number(products.find(product => product.id === item.productId)?.price) || 0) * Number(item.quantity || 0), 0);
}
export function addToCart(productId) {
  const cart = getCart(), item = cart.find(row => row.productId === productId);
  if (item) item.quantity += 1;
  else cart.push({ productId, quantity: 1 });
  writeStore(KEY, cart);
  showToast('Added to your bag');
  window.dispatchEvent(new CustomEvent('mj:cart-change'));
}
export function updateQuantity(productId, delta) {
  const cart = getCart(), item = cart.find(row => row.productId === productId);
  if (!item) return;
  item.quantity += delta;
  writeStore(KEY, cart.filter(row => row.quantity > 0));
  window.dispatchEvent(new CustomEvent('mj:cart-change'));
}
export function removeFromCart(productId) {
  writeStore(KEY, getCart().filter(row => row.productId !== productId));
  window.dispatchEvent(new CustomEvent('mj:cart-change'));
}
export function clearCart() {
  writeStore(KEY, []);
  window.dispatchEvent(new CustomEvent('mj:cart-change'));
}
export function renderCart(products) {
  const cart = getCart();
  if (!cart.length) return `<section class="success"><div class="success-mark">＋</div><h2>Your bag is ready when you are.</h2><p>Browse the shop and add something useful.</p><a class="button dark" href="shop.html">Explore products ↗</a></section>`;
  const rows = cart.map(item => {
    const product = products.find(row => row.id === item.productId);
    if (!product) return `<div class="cart-row"><div class="cart-thumb">!</div><div><h3>Product unavailable</h3><small>This item is no longer published.</small><div class="qty"><button class="remove" data-remove="${escapeHtml(item.productId)}">Remove</button></div></div><b>—</b></div>`;
    const stock = Math.max(0, Number(product.stock_quantity) || 0);
    return `<div class="cart-row"><div class="cart-thumb">✳</div><div><h3>${escapeHtml(product.name)}</h3><small>${money(product.price)} each · ${stock} available</small>${item.quantity > stock ? '<div class="notice">Please reduce the quantity to the available stock.</div>' : ''}<div class="qty"><button data-qty="${escapeHtml(product.id)}" data-delta="-1" aria-label="Remove one">−</button><span>${Number(item.quantity)}</span><button data-qty="${escapeHtml(product.id)}" data-delta="1" aria-label="Add one" ${Number(item.quantity) >= stock ? 'disabled' : ''}>+</button><button class="remove" data-remove="${escapeHtml(product.id)}">Remove</button></div></div><b>${money(product.price * item.quantity)}</b></div>`;
  }).join('');
  const subtotal = cartSubtotal(products);
  return `<div class="layout"><div>${rows}<p class="hint">Delivery fees are confirmed before you decide to proceed.</p></div><aside class="card"><h2>Order summary</h2><div class="totals"><div><span>Subtotal</span><b>${money(subtotal)}</b></div><div><span>Delivery</span><span>Confirmed later</span></div><div class="grand"><span>Total</span><b>${money(subtotal)}</b></div></div><a class="button dark" href="checkout.html">Checkout request →</a></aside></div>`;
}
