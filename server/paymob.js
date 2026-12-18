'use strict';
/* عميل Paymob المشترك — مصدر واحد لكل ما يخص البوابة:
   - قراءة الإعدادات والتحقق منها (اختبار/إنتاج منفصلان، ومفاتيح الإنتاج مرفوضة افتراضيًا).
   - إنشاء Intention وفتح صفحة الدفع المستضافة.
   - التحقق من توقيع الـ webhook (HMAC-SHA512 بالأسلوب الرسمي).
   - الاستعلام المباشر عن عملية، والاسترداد (refund) والتراجع (void) عبر واجهة Paymob الرسمية.
   يستخدمه server/payments.js (دفع الحجوزات) وserver/finance.js (دفع الاشتراكات والاسترداد) فلا يتكرر المنطق في مكانين. */
const crypto = require('crypto');

/* الحقول العشرون التي يُحسب بها HMAC لعملية دفع (نفس ترتيب توثيق Paymob الرسمي). */
const HMAC_FIELDS = ['amount_cents', 'created_at', 'currency', 'error_occured', 'has_parent_transaction', 'id', 'integration_id', 'is_3d_secure', 'is_auth', 'is_capture', 'is_refunded',
  'is_standalone_payment', 'is_voided', 'order.id', 'owner', 'pending', 'source_data.pan', 'source_data.sub_type', 'source_data.type', 'success'];

const getPath = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
const bool = v => v === true || v === 'true';

module.exports = function createPaymob(env) {
  const cfg = { enabled: env.PAYMENTS_ENABLED === '1', currency: (env.PAYMOB_CURRENCY || 'EGP').toUpperCase() };
  if (cfg.enabled) {
    const need = ['PAYMOB_SECRET_KEY', 'PAYMOB_PUBLIC_KEY', 'PAYMOB_INTEGRATION_ID', 'PAYMOB_HMAC_SECRET', 'APP_URL'].filter(k => !String(env[k] || '').trim());
    if (need.length) { console.error('\n[الدفع] PAYMENTS_ENABLED=1 لكن هذه المتغيرات ناقصة: ' + need.join(', ') + '\nراجع .env.example. تم إيقاف الخادم حتى لا تُقبل حجوزات بدون دفع.\n'); process.exit(1); }
    cfg.secretKey = env.PAYMOB_SECRET_KEY.trim(); cfg.publicKey = env.PAYMOB_PUBLIC_KEY.trim(); cfg.hmacSecret = env.PAYMOB_HMAC_SECRET.trim();
    cfg.apiKey = (env.PAYMOB_API_KEY || '').trim();   // اختياري: للاستعلام المباشر عن العملية
    cfg.base = (env.PAYMOB_BASE_URL || 'https://accept.paymob.com').replace(/\/+$/, '');
    cfg.integrationIds = String(env.PAYMOB_INTEGRATION_ID).split(',').map(s => +s.trim()).filter(n => Number.isInteger(n) && n > 0);
    if (!cfg.integrationIds.length) { console.error('[الدفع] PAYMOB_INTEGRATION_ID يجب أن يكون رقمًا (Integration ID لبطاقات الاختبار).'); process.exit(1); }
    cfg.appUrl = env.APP_URL.trim().replace(/\/+$/, '');
    cfg.webhookBase = (env.WEBHOOK_BASE_URL || env.APP_URL).trim().replace(/\/+$/, '');
    const live = k => /_live_/i.test(k);
    cfg.mode = live(cfg.secretKey) ? 'live' : 'test';
    if (live(cfg.secretKey) !== live(cfg.publicKey)) { console.error('[الدفع] مفتاحا Paymob (secret/public) من بيئتين مختلفتين (test/live).'); process.exit(1); }
    if (cfg.mode === 'live' && env.PAYMOB_ALLOW_LIVE !== '1') { console.error('[الدفع] مفاتيح الإنتاج (live) مرفوضة افتراضيًا لمنع الدفع الحقيقي بالخطأ. استخدم مفاتيح الاختبار، أو ضع PAYMOB_ALLOW_LIVE=1 عند الجاهزية.'); process.exit(1); }
    const hm = +env.PAYMENT_HOLD_MINUTES; cfg.holdMs = (Number.isInteger(hm) && hm >= 10 && hm <= 120 ? hm : 30) * 60000;
    console.log('[الدفع] Paymob مفعّل — الوضع: ' + (cfg.mode === 'test' ? 'اختبار (Sandbox)' : 'حقيقي (LIVE)') + ' — مهلة الحجز المؤقت ' + cfg.holdMs / 60000 + ' دقيقة' + (cfg.apiKey ? ' — الاستعلام المباشر مفعّل' : ' — الاستعلام المباشر غير مفعّل (PAYMOB_API_KEY غير موجود)'));
    if (!cfg.webhookBase.startsWith('https://')) console.warn('[الدفع] تنبيه: WEBHOOK_BASE_URL/APP_URL ليس HTTPS عام؛ لن يُرسَل notification_url لـ Paymob. استخدم نفقًا (ngrok) أو اضبط Callback من لوحة Paymob، أو فعّل PAYMOB_API_KEY للاستعلام المباشر.');
  }

  async function call(url, opts) {
    let r;
    try { r = await fetch(url, Object.assign({ signal: AbortSignal.timeout(15000) }, opts)); }
    catch (e) { return { ok: false, status: 0, body: null, error: 'network: ' + e.message }; }
    let j = null; try { j = await r.json(); } catch (e) { /* ليست JSON */ }
    return { ok: r.ok, status: r.status, body: j, error: '' };
  }

  /* ---------- Intention + صفحة الدفع ---------- */
  function billingFor(name, phone, email) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    const first = parts[0] || 'Customer', last = parts.slice(1).join(' ') || 'NA';
    let ph = String(phone || '').replace(/[\s-]/g, '');
    ph = ph.startsWith('+20') ? ph : ph.startsWith('20') ? '+' + ph : ph.startsWith('0') ? '+20' + ph.slice(1) : '+20' + ph;
    return { first_name: first.slice(0, 50), last_name: last.slice(0, 50), email: email, phone_number: ph, country: 'EG' };
  }

  /* body: { amountCents, items:[{name, amount, description, quantity}], billing, customer:{first_name,last_name,email}, extras, specialReference, redirectionUrl, expirationSeconds } */
  async function createIntention(body) {
    const amt = body.amountCents, b = body.billing;
    const payload = {
      amount: amt, currency: cfg.currency, payment_methods: cfg.integrationIds,
      items: body.items, billing_data: b, customer: body.customer,
      extras: body.extras || {}, special_reference: body.specialReference,
      redirection_url: body.redirectionUrl, expiration: body.expirationSeconds
    };
    if (cfg.webhookBase.startsWith('https://')) payload.notification_url = cfg.webhookBase + '/api/payments/paymob/webhook';
    const r = await call(cfg.base + '/v1/intention/', { method: 'POST', headers: { Authorization: 'Token ' + cfg.secretKey, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    if (!r.ok || !r.body || typeof r.body.client_secret !== 'string') throw new Error('paymob intention failed: HTTP ' + r.status + ' ' + JSON.stringify(r.body || {}).slice(0, 300));
    return r.body;
  }
  const checkoutUrl = cs => cfg.base + '/unifiedcheckout/?publicKey=' + encodeURIComponent(cfg.publicKey) + '&clientSecret=' + encodeURIComponent(cs);

  /* ---------- HMAC ---------- */
  function hmacOf(obj) {
    const s = HMAC_FIELDS.map(f => { const v = getPath(obj, f); return v == null ? '' : String(v); }).join('');
    return crypto.createHmac('sha512', cfg.hmacSecret).update(s).digest('hex');
  }
  function hmacValid(obj, given) {
    if (typeof given !== 'string' || !/^[a-f0-9]{128}$/i.test(given)) return false;
    return crypto.timingSafeEqual(Buffer.from(hmacOf(obj), 'hex'), Buffer.from(given.toLowerCase(), 'hex'));
  }

  /* ---------- تطبيع عملية دفع ---------- */
  function normalizeTx(o, fallbackMerchantId) {
    const ord = o.order && typeof o.order === 'object' ? o.order : {};
    return {
      txnId: Number.isInteger(+o.id) ? +o.id : null, orderId: ord.id != null ? +ord.id : (o.order_id != null ? +o.order_id : null),
      merchantOrderId: ord.merchant_order_id != null ? String(ord.merchant_order_id) : (fallbackMerchantId || null),
      amountCents: Number.isInteger(+o.amount_cents) ? +o.amount_cents : null, currency: String(o.currency || ''),
      success: bool(o.success), pending: bool(o.pending), voided: bool(o.is_voided), refunded: bool(o.is_refunded), auth: bool(o.is_auth) && !bool(o.is_capture),
      isRefund: bool(o.is_refund), isVoid: bool(o.is_void),
      parentTxnId: o.parent_transaction != null && o.parent_transaction !== '' ? (Number.isInteger(+o.parent_transaction) ? +o.parent_transaction : null) : null,
      integrationId: o.integration_id != null ? +o.integration_id : null, reason: String((o.data && o.data.message) || o.txn_response_code || '').replace(/[^\w .,:()-]/g, '').slice(0, 120)
    };
  }

  /* ---------- الاستعلام المباشر ---------- */
  let tokenCache = { v: '', exp: 0 };
  async function authToken() {
    if (tokenCache.v && tokenCache.exp > Date.now()) return tokenCache.v;
    const r = await call(cfg.base + '/api/auth/tokens', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ api_key: cfg.apiKey }) });
    if (!r.ok || !r.body || !r.body.token) throw new Error('paymob auth failed: HTTP ' + r.status);
    tokenCache = { v: r.body.token, exp: Date.now() + 50 * 60000 }; return tokenCache.v;
  }
  async function inquire({ merchantOrderId, orderId }) {
    if (!cfg.enabled || !cfg.apiKey) return null;
    const token = await authToken();
    const body = { auth_token: token, merchant_order_id: merchantOrderId };
    if (orderId != null) body.order_id = String(orderId);
    const r = await call(cfg.base + '/api/ecommerce/orders/transaction_inquiry', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(body) });
    if (!r.ok || !r.body || typeof r.body !== 'object' || r.body.id == null) return null;
    const tx = normalizeTx(r.body, merchantOrderId);
    if (merchantOrderId && tx.merchantOrderId !== merchantOrderId) return null;   // الرد يجب أن يخص نفس العملية
    return tx;
  }

  /* ---------- الاسترداد والتراجع ----------
     POST {base}/api/acceptance/void_refund/refund  — Authorization: Token <secret_key> — {transaction_id, amount_cents}
     POST {base}/api/acceptance/void_refund/void    — Authorization: Token <secret_key> — {transaction_id}
     لا نعيد المحاولة تلقائيًا أبدًا: أي رد غامض يعود للوحة الإدارة ليقرر. */
  async function refund({ transactionId, amountCents }) {
    if (!cfg.enabled) return { ok: false, status: 0, body: null, error: 'payments_disabled' };
    return call(cfg.base + '/api/acceptance/void_refund/refund', { method: 'POST', headers: { Authorization: 'Token ' + cfg.secretKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ transaction_id: transactionId, amount_cents: amountCents }) });
  }
  async function voidTxn({ transactionId }) {
    if (!cfg.enabled) return { ok: false, status: 0, body: null, error: 'payments_disabled' };
    return call(cfg.base + '/api/acceptance/void_refund/void', { method: 'POST', headers: { Authorization: 'Token ' + cfg.secretKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ transaction_id: transactionId }) });
  }

  return { cfg, billingFor, createIntention, checkoutUrl, hmacOf, hmacValid, normalizeTx, authToken, inquire, refund, voidTxn };
};
module.exports.HMAC_FIELDS = HMAC_FIELDS;
