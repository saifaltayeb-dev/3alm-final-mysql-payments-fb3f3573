# Paymob, subscriptions, refunds — setup and operating guide

> بالعربي باختصار: كل شيء يعمل في **وضع الاختبار** الآن. لا يمكن تشغيل الدفع الحقيقي (Live) قبل تفعيل حساب Paymob التجاري.
> لا يوجد أي مكان في الكود يعرض دفعًا ناجحًا لم تؤكده البوابة، ولا يُفعَّل اشتراك إلا بعد تحقق الدفع.

## 1. What the code does

| Concern | Where | Notes |
|---|---|---|
| Paymob client (intention, HMAC, inquiry, refund) | `server/paymob.js` | one shared client for bookings and subscriptions |
| Booking payments | `server/payments.js` | existing flow, now delegates to `paymob.js` |
| Manual payments (InstaPay / Vodafone Cash) | `server/manual.js` | unchanged |
| Subscriptions, commission, ledger, refunds, settlements | `server/finance.js` | new |
| Webhook | `POST /api/payments/paymob/webhook` | one URL handles booking payments, subscription payments and refund confirmations |

Endpoints used (all official Paymob, nothing invented):

* `POST {base}/v1/intention/` — create the payment intention (Authorization: `Token <secret key>`).
* Unified checkout page: `{base}/unifiedcheckout/?publicKey=…&clientSecret=…`
* `POST {base}/api/auth/tokens` — legacy API key → auth token (used only for inquiry).
* `POST {base}/api/ecommerce/orders/transaction_inquiry` — server-side status check.
* `POST {base}/api/acceptance/void_refund/refund` — refund (Authorization: `Token <secret key>`, body `{transaction_id, amount_cents}`).

Webhook authenticity: HMAC-SHA512 over the 20 official fields, compared in constant time. A callback without a valid `?hmac=` is rejected with 401 and changes nothing.

## 2. Environment variables

```ini
PAYMENTS_ENABLED=1
PAYMOB_SECRET_KEY=egy_sk_test_...      # test keys only until the merchant account is live
PAYMOB_PUBLIC_KEY=egy_pk_test_...
PAYMOB_INTEGRATION_ID=12345            # Developers → Payment Integrations → "Online Card" id
PAYMOB_HMAC_SECRET=...                 # Settings → Account Info → HMAC
PAYMOB_API_KEY=...                     # optional: enables server-side inquiry + /refresh
APP_URL=https://your-app.up.railway.app
WEBHOOK_BASE_URL=                      # optional, must be public HTTPS to receive webhooks
PAYMOB_ALLOW_LIVE=0                    # must be 1 before live keys are accepted at all
```

Rules enforced at startup:

* `PAYMENTS_ENABLED=1` without the five required variables → the server refuses to start (no bookings without payment).
* Mixing a `_test_` secret key with a `_live_` public key → refuses to start.
* Live keys with `PAYMOB_ALLOW_LIVE=0` → refuses to start, so a real charge cannot happen by accident.
* Secret keys never reach the browser: the API returns only `enabled`, `mode`, prices and a checkout URL.

## 3. Test mode (works today)

1. Put the test keys above, `PAYMENTS_ENABLED=1`, and start: `npm start`.
2. Pay a booking or a subscription with a Paymob test card from the dashboard (Test cards page).
3. Two independent confirmations are possible:
   * **Webhook** — needs a public HTTPS URL (`WEBHOOK_BASE_URL`); set it in the Paymob dashboard too if you prefer the dashboard callback.
   * **Inquiry** — `PAYMOB_API_KEY` set; the return page calls `/refresh`, which asks Paymob directly. This is why local testing works without ngrok.
4. What is proven without Paymob at all: `tests/payments.test.js` and `tests/finance.test.js` run a fake Paymob server (intention, inquiry, refund) and assert signatures, amounts, duplicates and every status.

Nothing in this repo can make a real charge while `PAYMOB_ALLOW_LIVE=0`.

## 4. Live mode — what still needs your account

Blocked on Paymob, not on code:

1. **Merchant account approval** (KYC, bank account). Until then only test keys exist.
2. **Live keys** (`egy_sk_live_…`, `egy_pk_live_…`) + the live integration id + the live HMAC secret.
3. **Live integration enabled** for the payment methods you want (card, wallets). Wallets need to be requested from Paymob.
4. **Public HTTPS webhook** (your Railway domain) registered in the dashboard, or `PAYMOB_API_KEY` + inquiry only.
5. **Refunds**: available by API for cards, Apple Pay, Google Pay, wallets, BNPL and bank installments per Paymob's matrix; Kiosk has no refund path. Confirm per method in your dashboard before promising refunds.
6. **Payouts / split payments**: not used. The platform does not move money to owners automatically; see §6.

When the account is live: replace the four live values, set `PAYMOB_ALLOW_LIVE=1`, restart, and do one real minimum-amount charge and one refund before announcing it.

## 5. Subscription billing

* Premium = 500 EGP / 90 days, 0% commission. Free = 0 EGP, 10% commission.
* Every period is a **one-time payment you approve**: there is no stored card and no automatic charge. Auto-renew would require Paymob subscription plans enabled on your merchant account; it is deliberately not faked.
* Activation happens only after a verified payment (webhook or inquiry). A duplicate webhook activates once (`finance_events` + unique index).
* Renewal of the same plan extends from the current `expires_at`; upgrading replaces the active row (`superseded`).
* Expiry is automatic: an expired subscription falls back to Free for **future** bookings only. Each booking stores a snapshot (`plan_id`, `commission_bp`, `commission_cents`, `owner_cents`) at creation time, so a plan change never rewrites history.
* Reminders: 7 days and 1 day before expiry, sent by email when SMTP/Resend/Brevo is configured (otherwise printed to the server log), once per stage (`finance_events`).

## 6. Money flow and settlement

* Commission is computed on the server from the booking price stored in the database; the browser never sends an amount.
* Ledger (`financial_transactions`, append-only, one idempotency key per event):
  `platform_commission`, `owner_entitlement`, `commission_reversal`, `owner_entitlement_reversal`, `refund`, `subscription_fee`, `gateway_fee`, `adjustment`, `settlement_paid`.
* Owner balance = `owner_entitlement + owner_entitlement_reversal + gateway_fee + adjustment + settlement_paid`.
* Platform revenue = `platform_commission + commission_reversal + subscription_fee`.
* `refund` rows are cash-flow records; they are not added to the owner balance (the owner's reduction is the `owner_entitlement_reversal` row).
* Paymob fees are **not** exposed by the API. Enter the real fee per settlement as a `gateway_fee` adjustment if you want net-of-fees reporting.
* Settlement = an internal record: the platform team transfers the money (bank transfer / InstaCash) and records the reference; `POST /api/admin/settlements/:id/pay` writes `settlement_paid`. No automatic payout is claimed anywhere.

## 7. Refunds

Flow: customer requests → admin approves (optionally a **partial** amount) or rejects → admin processes:
* card/wallet payment → `POST /api/acceptance/void_refund/refund` with the original `transaction_id`; the request becomes `refunded` only when Paymob answers `success: true`, or later when a parent-transaction callback with `is_refunded: true` arrives;
* manual payment (InstaPay / Vodafone) → the admin performs the transfer outside the platform and records its reference; status becomes `refunded` with that reference (this is a record, not a gateway confirmation, and the UI says so).
* A gateway refusal → `failed` with the gateway message; a timeout → stays `approved` with a note telling the admin to check the dashboard **before** retrying. No automatic retries.
* Duplicates: one open request per booking (partial unique index), refunds cannot exceed the captured amount minus what was already refunded, and `finalizeRefund` is idempotent.
* Commission and owner entitlement are reversed proportionally to the refunded amount.

## 8. Status vocabulary

Payments: `pending → paid | failed | cancelled | expired | refunded`.
Refund requests: `pending → approved | rejected`, then `approved → processing → refunded | failed`.
Subscriptions: `active → expired | cancelled | superseded`.
