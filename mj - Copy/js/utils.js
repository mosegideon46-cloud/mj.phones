export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
export const money = amount => `KSh ${Number(amount || 0).toLocaleString('en-KE')}`;
export const readStore = (key, fallback) => { try { const value = JSON.parse(localStorage.getItem(key)); return value ?? fallback; } catch { return fallback; } };
export const writeStore = (key, value) => localStorage.setItem(key, JSON.stringify(value));
export const makeReference = (prefix = 'MJ') => `${prefix}-${Date.now().toString().slice(-8)}`;
export function showToast(message, type = 'info') { const node = $('#toast'); if (!node) return; node.textContent = message; node.dataset.type = type; node.classList.add('show'); clearTimeout(showToast.timer); showToast.timer = setTimeout(() => node.classList.remove('show'), 2600); }
export const formData = form => Object.fromEntries(new FormData(form).entries());
export function setBusy(form, busy, label = 'Please wait…') { const button = $('button[type="submit"]', form); if (!button) return; if (busy) { button.dataset.label = button.textContent; button.disabled = true; button.textContent = label; } else { button.disabled = false; button.textContent = button.dataset.label || 'Submit'; } }

export function normalizeKenyanPhone(value) { let digits=String(value||'').replace(/\D/g,''); if(digits.startsWith('00'))digits=digits.slice(2); if(digits.startsWith('0')&&digits.length===10)digits=`254${digits.slice(1)}`; else if((digits.startsWith('7')||digits.startsWith('1'))&&digits.length===9)digits=`254${digits}`; return /^254[17]\d{8}$/.test(digits)?digits:null; }
export const callLink = value => { const n=normalizeKenyanPhone(value); return n?`tel:+${n}`:null; };
export const whatsappLink = (value,message='') => { const n=normalizeKenyanPhone(value); return n?`https://wa.me/${n}${message?`?text=${encodeURIComponent(message)}`:''}`:null; };
