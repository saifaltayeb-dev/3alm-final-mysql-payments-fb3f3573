# API reference — payments, refunds, subscriptions, finance

All endpoints are JSON, same-origin, cookie session (`sid`, HttpOnly). Non-GET requests require `Content-Type: application/json` and, when the browser sends one, a matching `Origin`. Errors: `{ "error": "…", "field": "…"? }` with 400/401/403/404/409/429/502.

Money is always returned in **EGP as a number of pounds** (`amount`), and stored in **integer piasters** (`amount_cents`) in SQLite. Never send money values to the server: it uses only its own stored prices.

## Booking payments (existing, unchanged behaviour)

| Method | Path | Who | Purpose |
|---|---|---|---|
| GET | `/api/payments/config` | any | `{enabled, mode, currency, holdMinutes}` |
| POST | `/api/payments/checkout` | user | `{bookingId}` → `{payment, checkoutUrl}` (Paymob intention) |
| GET | `/api/payments/booking/:bookingId` | owner of the booking / admin | payment detail + `canPay`, `holdSecondsLeft`, manual methods |
| POST | `/api/payments/booking/:bookingId/method` | user | choose `paymob` / `instapay` / `vodafone` / `demo` |
| POST | `/api/payments/booking/:bookingId/submit` | user | `{reference, receipt?}` for a manual transfer |
| POST | `/api/payments/booking/:bookingId/demo-pay` | user | demo only, when no real method is configured |
| GET | `/api/payments/booking/:bookingId/receipt` | booking owner / stadium owner / admin | private receipt image |
| GET | `/api/payments/:paymentId` | owner / admin | verified payment + booking detail |
| POST | `/api/payments/:paymentId/refresh` | owner / admin | ask Paymob (if `PAYMOB_API_KEY`), then return DB state |
| POST | `/api/payments/:paymentId/cancel` | owner / admin | cancel an unpaid payment and free the slot |
| POST | `/api/payments/paymob/webhook?hmac=…` | Paymob | HMAC-verified; handles booking payments, subscription payments and refund confirmations |

## Payment history (customer)

`GET /api/payments/history` → `{payments[], refunds[], summary{paid, refunded, count}}`
Each payment row: `{kind: 'card'|'manual'|'demo', id, bookingId, amount, currency, status, mode, method, createdAt, paidAt, stadiumId, stadiumName, date, hour, duration, bookingStatus, needsReview, refundable}`.

## Refunds

| Method | Path | Who | Body / result |
|---|---|---|---|
| POST | `/api/refunds` | customer / owner / admin | `{bookingId, reasonCode, reasonText?}` → `{refund}` (201) |
| GET | `/api/refunds/mine` | signed in | `{refunds[], reasons[]}` |
| GET | `/api/refunds/:id` | requester / admin | `{refund}` |
| GET | `/api/admin/refunds?status=` | admin | `{refunds[]}` |
| POST | `/api/admin/refunds/:id/approve` | admin | `{amount?, note?}` — `amount` in EGP enables a partial refund |
| POST | `/api/admin/refunds/:id/reject` | admin | `{note}` (required) |
| POST | `/api/admin/refunds/:id/process` | admin | `{reference?}` — Paymob refund, or the manual transfer reference |

Eligibility (server-side): a captured payment exists; the booking is cancelled, or confirmed and at least 24 h away; no other open request; the amount never exceeds the remaining refundable amount.

## Subscriptions (owner)

| Method | Path | Body / result |
|---|---|---|
| GET | `/api/subscriptions/plans` | `{plans[], current, subscription}` |
| GET | `/api/subscriptions/mine` | `{current, subscription, plans[], history[], payments[]}` |
| POST | `/api/subscriptions/checkout` | `{planId}` → `{plan, payment, checkoutUrl}`; for the Free plan it switches immediately (`switched: true`) |
| POST | `/api/subscriptions/free` | switches to Free now |
| GET | `/api/subscriptions/payments/:id` | `{payment, subscription, current}` |
| POST | `/api/subscriptions/payments/:id/refresh` | asks Paymob, then returns the verified state |

Admin: `POST /api/admin/subscriptions {ownerId, planId, note}` (manual activation, note required), `POST /api/admin/subscriptions/:id/cancel {note?}`.

## Finance dashboards

| Method | Path | Who | Result |
|---|---|---|---|
| GET | `/api/owner/finance` | owner | `{plan{current, subscription, plans[], history[]}, totals, payments[], subscriptionPayments[], refunds[], settlements[]}` |
| GET | `/api/owner/refunds` | owner | `{refunds[]}` for their stadiums |
| GET | `/api/admin/finance?from&to&kind` | admin | `{period, totals, transactions[], refunds[], subscriptions[], settlements[], failedPayments[], subscriptionPayments[]}` |
| GET | `/api/admin/settlements` | admin | `{settlements[]}` |
| POST | `/api/admin/settlements` | admin | `{ownerId, from, to, note?}` → `{settlement}` (201) |
| POST | `/api/admin/settlements/:id/pay` | admin | `{reference, method?, note?}` → `{settlement}` |

`totals` (owner): `{bookings, confirmed, gross, commission, ownerNet, reversed, refundsPaid, refundsOpen, refundsCount, unpaidBalance}`.
`totals` (admin): `{commissionAccrued, commissionReversed, commissionNet, subscriptionRevenue, refundsPaid, refundsCount, ownerPayable, settlementsPaid}`.

## Status codes you will actually see

* `409` — slot taken, payment window expired, plan not purchasable, refund already open, refund not approved yet.
* `502` — Paymob unreachable or refused the operation (message says whether to retry).
* `429` — rate limit on checkout / refund requests / manual submits.
