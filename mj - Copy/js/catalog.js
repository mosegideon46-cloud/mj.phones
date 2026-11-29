import { getSupabase } from './supabase.js';
import { escapeHtml, money } from './utils.js';

export const demoProducts = [];

export async function getCategories() {
  const client = await getSupabase();
  if (!client) return [];
  const { data, error } = await client.from('categories')
    .select('id,name,description,image_url,is_active')
    .eq('is_active', true)
    .order('name');
  if (error) {
    console.error('Could not load active categories:', error.message);
    return [];
  }
  return data || [];
}

export async function getProducts(categories = []) {
  const client = await getSupabase();
  if (!client) return [];
  const { data, error } = await client.from('products')
    .select('id,category_id,name,brand,model,description,selling_price,stock_quantity,image_url,is_active,created_at')
    .eq('is_active', true)
    .order('created_at', { ascending: false });
  if (error) {
    console.error('Could not load published products:', error.message);
    return [];
  }
  const names = new Map((categories || []).map(category => [category.id, category.name]));
  return (data || []).map(row => ({
    ...row,
    category: names.get(row.category_id) || 'Other',
    price: Number(row.selling_price),
    image: row.image_url || '',
    tag: row.brand || row.model || names.get(row.category_id) || 'PRODUCT'
  }));
}

function safeImage(url) {
  try {
    const parsed = new URL(url, location.origin);
    return ['https:', 'http:'].includes(parsed.protocol) ? escapeHtml(parsed.href) : '';
  } catch {
    return '';
  }
}

function visualFor(product) {
  const category = String(product.category || '').toLowerCase();
  const label = `${product.name || ''} ${product.brand || ''} ${product.model || ''} ${category}`.toLowerCase();
  if (/phone|iphone|samsung|pixel|tecno|infinix|xiaomi/.test(label)) return 'phone';
  if (/headphone|earbud|audio|speaker/.test(label)) return 'audio';
  if (/watch|band/.test(label)) return 'watch';
  return 'accessory';
}

export function productCard(product) {
  const image = safeImage(product.image);
  const visual = visualFor(product);
  const inStock = Number(product.stock_quantity) > 0;
  return `<article class="product-card"><a class="product-image ${visual}" href="product.html?id=${encodeURIComponent(product.id)}">${image ? `<img src="${image}" alt="${escapeHtml(product.name)}" loading="lazy">` : ''}<span class="tag">${escapeHtml(product.tag || product.category)}</span></a><div class="product-info"><small>${escapeHtml(String(product.category || 'OTHER').toUpperCase())}</small><h3><a href="product.html?id=${encodeURIComponent(product.id)}">${escapeHtml(product.name)}</a></h3><div class="product-bottom"><span>${money(product.price)}</span><button class="add" data-add="${escapeHtml(product.id)}" aria-label="Add ${escapeHtml(product.name)} to bag" ${inStock ? '' : 'disabled'}>+</button></div><small>${inStock ? `${Number(product.stock_quantity)} available` : 'Out of stock'}</small></div></article>`;
}

export function productImage(product) {
  const image = safeImage(product.image);
  return `<div class="product-image ${visualFor(product)}" style="height:390px">${image ? `<img src="${image}" alt="${escapeHtml(product.name)}">` : ''}</div>`;
}
