-- 3ALM ELSHABAB — MySQL 8.0 schema (source of truth for the MySQL deployment)
-- Money: BIGINT piasters (1 EGP = 100). Never DECIMAL-as-float, never FLOAT/DOUBLE for money.
-- Timestamps: BIGINT epoch milliseconds (same values the app already writes on SQLite).
-- Idempotent: every object is CREATE TABLE IF NOT EXISTS, so it can run on every boot.
-- Applied automatically at startup by server/db.js when the MySQL driver is active.

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS meta (
  k VARCHAR(64) NOT NULL PRIMARY KEY,
  v VARCHAR(255) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS users (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  email VARCHAR(160) NOT NULL,
  phone VARCHAR(20) NOT NULL DEFAULT '',
  role VARCHAR(8) NOT NULL DEFAULT 'user',
  pass_hash VARCHAR(255) NOT NULL,
  created_at BIGINT NOT NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'active',
  email_verified TINYINT NOT NULL DEFAULT 1,
  UNIQUE KEY ux_users_email (email),
  CONSTRAINT ck_users_role CHECK (role IN ('user','owner','admin')),
  CONSTRAINT ck_users_status CHECK (status IN ('active','suspended'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS sessions (
  token_hash CHAR(64) NOT NULL PRIMARY KEY,
  user_id BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  KEY idx_sessions_user (user_id),
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS owner_codes (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  code_hash CHAR(64) NOT NULL,
  hint VARCHAR(8) NOT NULL,
  label VARCHAR(120) NOT NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'active',
  expires_at BIGINT NOT NULL,
  created_by BIGINT NOT NULL,
  created_at BIGINT NOT NULL,
  used_by BIGINT NULL,
  used_at BIGINT NULL,
  replaced_by BIGINT NULL,
  UNIQUE KEY ux_codes_hash (code_hash),
  KEY idx_codes_status (status),
  CONSTRAINT fk_codes_creator FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT fk_codes_used_by FOREIGN KEY (used_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT ck_codes_status CHECK (status IN ('active','used','revoked'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS stadiums (
  id VARCHAR(24) NOT NULL PRIMARY KEY,
  owner_id BIGINT NULL,
  name VARCHAR(80) NOT NULL,
  location VARCHAR(120) NOT NULL,
  location_ar VARCHAR(120) NOT NULL,
  type VARCHAR(8) NOT NULL,
  type_label VARCHAR(40) NOT NULL,
  players INT NOT NULL,
  price BIGINT NOT NULL,
  rating DOUBLE NOT NULL DEFAULT 0,
  features MEDIUMTEXT NOT NULL,
  images MEDIUMTEXT NOT NULL,
  bookable TINYINT NOT NULL DEFAULT 1,
  published TINYINT NOT NULL DEFAULT 1,
  open INT NOT NULL DEFAULT 8,
  close INT NOT NULL DEFAULT 24,
  surface VARCHAR(40) NOT NULL DEFAULT '',
  size VARCHAR(40) NOT NULL DEFAULT '',
  description VARCHAR(600) NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  lat DOUBLE NULL,
  lng DOUBLE NULL,
  instapay_number VARCHAR(40) NOT NULL DEFAULT '',
  instapay_on TINYINT NOT NULL DEFAULT 0,
  vodafone_number VARCHAR(20) NOT NULL DEFAULT '',
  vodafone_on TINYINT NOT NULL DEFAULT 0,
  paymob_on TINYINT NOT NULL DEFAULT 1,
  KEY idx_stadiums_owner (owner_id),
  CONSTRAINT fk_stadiums_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS bookings (
  id VARCHAR(24) NOT NULL PRIMARY KEY,
  verify_code VARCHAR(8) NULL,
  user_id BIGINT NOT NULL,
  stadium_id VARCHAR(24) NOT NULL,
  date CHAR(10) NOT NULL,
  hour INT NOT NULL,
  duration INT NOT NULL,
  price BIGINT NOT NULL,
  name VARCHAR(80) NOT NULL,
  phone VARCHAR(20) NOT NULL,
  notes VARCHAR(300) NOT NULL DEFAULT '',
  status VARCHAR(16) NOT NULL DEFAULT 'confirmed',
  created_at BIGINT NOT NULL,
  cancelled_at BIGINT NULL,
  cancelled_by VARCHAR(8) NULL,
  cancel_reason VARCHAR(200) NOT NULL DEFAULT '',
  hold_expires_at BIGINT NULL,
  pay_method VARCHAR(12) NULL,
  paid_at BIGINT NULL,
  refund_amount BIGINT NOT NULL DEFAULT 0,
  refund_status VARCHAR(10) NOT NULL DEFAULT 'none',
  plan_id VARCHAR(16) NULL,
  plan_name VARCHAR(24) NOT NULL DEFAULT '',
  commission_bp INT NOT NULL DEFAULT 0,
  commission_cents BIGINT NOT NULL DEFAULT 0,
  owner_cents BIGINT NOT NULL DEFAULT 0,
  refunded_cents BIGINT NOT NULL DEFAULT 0,
  UNIQUE KEY ux_bookings_verify (verify_code),
  KEY idx_bookings_user (user_id),
  KEY idx_bookings_stadium (stadium_id),
  KEY idx_bookings_status (status),
  CONSTRAINT fk_bookings_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_bookings_stadium FOREIGN KEY (stadium_id) REFERENCES stadiums(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS booking_slots (
  stadium_id VARCHAR(24) NOT NULL,
  date CHAR(10) NOT NULL,
  hour INT NOT NULL,
  booking_id VARCHAR(24) NOT NULL,
  PRIMARY KEY (stadium_id, date, hour),
  KEY idx_slots_booking (booking_id),
  CONSTRAINT fk_slots_stadium FOREIGN KEY (stadium_id) REFERENCES stadiums(id) ON DELETE CASCADE,
  CONSTRAINT fk_slots_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS messages (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  email VARCHAR(160) NOT NULL,
  subject VARCHAR(160) NOT NULL,
  message TEXT NOT NULL,
  created_at BIGINT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS stadium_blocks (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  stadium_id VARCHAR(24) NOT NULL,
  date CHAR(10) NOT NULL,
  hour_from INT NOT NULL,
  hour_to INT NOT NULL,
  reason VARCHAR(100) NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  KEY idx_blocks (stadium_id, date),
  CONSTRAINT fk_blocks_stadium FOREIGN KEY (stadium_id) REFERENCES stadiums(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS trust_events (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT NOT NULL,
  booking_id VARCHAR(24) NULL,
  kind VARCHAR(20) NOT NULL,
  delta INT NOT NULL,
  created_at BIGINT NOT NULL,
  UNIQUE KEY ux_trust_booking_kind (booking_id, kind),
  KEY idx_trust_user (user_id),
  CONSTRAINT fk_trust_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS auth_tokens (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT NOT NULL,
  kind VARCHAR(8) NOT NULL,
  via VARCHAR(8) NULL,
  token_hash CHAR(64) NOT NULL,
  expires_at BIGINT NOT NULL,
  used_at BIGINT NULL,
  created_at BIGINT NOT NULL,
  code_hash CHAR(64) NULL,
  attempts INT NOT NULL DEFAULT 0,
  code_expires_at BIGINT NULL,
  UNIQUE KEY ux_tokens_hash (token_hash),
  KEY idx_tokens_user (user_id, kind),
  CONSTRAINT fk_tokens_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT ck_tokens_kind CHECK (kind IN ('verify','reset','otp'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS payments (
  id VARCHAR(24) NOT NULL PRIMARY KEY,
  booking_id VARCHAR(24) NOT NULL,
  user_id BIGINT NOT NULL,
  amount_cents BIGINT NOT NULL,
  currency VARCHAR(3) NOT NULL DEFAULT 'EGP',
  status VARCHAR(10) NOT NULL DEFAULT 'pending',
  mode VARCHAR(6) NOT NULL DEFAULT 'test',
  intention_id VARCHAR(64) NULL,
  paymob_order_id BIGINT NULL,
  client_secret VARCHAR(255) NULL,
  paymob_txn_id BIGINT NULL,
  failure_reason VARCHAR(200) NOT NULL DEFAULT '',
  review_note VARCHAR(200) NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  paid_at BIGINT NULL,
  KEY idx_payments_booking (booking_id),
  KEY idx_payments_order (paymob_order_id),
  KEY idx_payments_txn (paymob_txn_id),
  CONSTRAINT fk_payments_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT fk_payments_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT ck_payments_status CHECK (status IN ('pending','paid','failed','cancelled','expired','refunded'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS payment_events (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  payment_id VARCHAR(24) NULL,
  event_key VARCHAR(120) NOT NULL,
  source VARCHAR(10) NOT NULL,
  paymob_txn_id BIGINT NULL,
  success TINYINT NULL,
  amount_cents BIGINT NULL,
  outcome VARCHAR(40) NOT NULL,
  created_at BIGINT NOT NULL,
  UNIQUE KEY ux_payment_events_key (event_key),
  KEY idx_payment_events_payment (payment_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS manual_payments (
  id VARCHAR(24) NOT NULL PRIMARY KEY,
  booking_id VARCHAR(24) NOT NULL,
  user_id BIGINT NOT NULL,
  method VARCHAR(12) NULL,
  amount BIGINT NOT NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'awaiting',
  sender_ref VARCHAR(40) NOT NULL DEFAULT '',
  receipt_file VARCHAR(64) NULL,
  reject_reason VARCHAR(200) NOT NULL DEFAULT '',
  submitted_at BIGINT NULL,
  decided_by BIGINT NULL,
  decided_at BIGINT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  UNIQUE KEY ux_manual_booking (booking_id),
  KEY idx_manual_status (status),
  CONSTRAINT fk_manual_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT fk_manual_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT ck_manual_status CHECK (status IN ('awaiting','submitted','paid','rejected','cancelled','expired'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------- finance ----------------
CREATE TABLE IF NOT EXISTS subscription_plans (
  id VARCHAR(16) NOT NULL PRIMARY KEY,
  name VARCHAR(40) NOT NULL,
  name_ar VARCHAR(40) NOT NULL,
  price_cents BIGINT NOT NULL,
  duration_days INT NOT NULL,
  commission_bp INT NOT NULL,
  selectable TINYINT NOT NULL DEFAULT 1,
  sort INT NOT NULL DEFAULT 0,
  description VARCHAR(200) NOT NULL DEFAULT '',
  description_en VARCHAR(200) NOT NULL DEFAULT ''
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS owner_subscriptions (
  id VARCHAR(24) NOT NULL PRIMARY KEY,
  owner_id BIGINT NOT NULL,
  plan_id VARCHAR(16) NOT NULL,
  status VARCHAR(12) NOT NULL,
  starts_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  price_cents BIGINT NOT NULL,
  currency VARCHAR(3) NOT NULL DEFAULT 'EGP',
  payment_id VARCHAR(24) NULL,
  note VARCHAR(200) NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  ended_at BIGINT NULL,
  -- MySQL has no partial indexes: a generated column makes "one active subscription per owner" a real unique constraint
  active_owner BIGINT GENERATED ALWAYS AS (IF(status = 'active', owner_id, NULL)) VIRTUAL,
  UNIQUE KEY ux_sub_active (active_owner),
  KEY idx_sub_owner (owner_id, created_at),
  CONSTRAINT fk_sub_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_sub_plan FOREIGN KEY (plan_id) REFERENCES subscription_plans(id),
  CONSTRAINT ck_sub_status CHECK (status IN ('active','expired','cancelled','superseded'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS subscription_payments (
  id VARCHAR(24) NOT NULL PRIMARY KEY,
  owner_id BIGINT NOT NULL,
  plan_id VARCHAR(16) NOT NULL,
  amount_cents BIGINT NOT NULL,
  currency VARCHAR(3) NOT NULL DEFAULT 'EGP',
  status VARCHAR(10) NOT NULL,
  mode VARCHAR(6) NOT NULL DEFAULT 'test',
  intention_id VARCHAR(64) NULL,
  paymob_order_id BIGINT NULL,
  client_secret VARCHAR(255) NULL,
  paymob_txn_id BIGINT NULL,
  subscription_id VARCHAR(24) NULL,
  failure_reason VARCHAR(200) NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  paid_at BIGINT NULL,
  UNIQUE KEY ux_subpay_txn (paymob_txn_id),
  KEY idx_subpay_owner (owner_id, created_at),
  CONSTRAINT fk_subpay_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_subpay_plan FOREIGN KEY (plan_id) REFERENCES subscription_plans(id),
  CONSTRAINT ck_subpay_status CHECK (status IN ('pending','paid','failed','cancelled','expired'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS commission_records (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  booking_id VARCHAR(24) NOT NULL,
  owner_id BIGINT NULL,
  stadium_id VARCHAR(24) NOT NULL,
  plan_id VARCHAR(16) NOT NULL,
  plan_name VARCHAR(24) NOT NULL,
  commission_bp INT NOT NULL,
  gross_cents BIGINT NOT NULL,
  commission_cents BIGINT NOT NULL,
  owner_cents BIGINT NOT NULL,
  reversed_cents BIGINT NOT NULL DEFAULT 0,
  gateway_fee_cents BIGINT NOT NULL DEFAULT 0,
  status VARCHAR(10) NOT NULL DEFAULT 'accrued',
  settlement_id VARCHAR(24) NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  UNIQUE KEY ux_comm_booking (booking_id),
  KEY idx_comm_owner (owner_id, created_at),
  KEY idx_comm_status (status),
  CONSTRAINT fk_comm_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT fk_comm_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT ck_comm_status CHECK (status IN ('accrued','settled'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS financial_transactions (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  owner_id BIGINT NULL,
  booking_id VARCHAR(24) NULL,
  subscription_id VARCHAR(24) NULL,
  refund_id VARCHAR(24) NULL,
  kind VARCHAR(32) NOT NULL,
  amount_cents BIGINT NOT NULL,
  currency VARCHAR(3) NOT NULL DEFAULT 'EGP',
  idempotency_key VARCHAR(160) NOT NULL,
  memo VARCHAR(200) NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  UNIQUE KEY ux_fin_key (idempotency_key),
  KEY idx_fin_owner (owner_id, created_at),
  KEY idx_fin_kind (kind, created_at),
  KEY idx_fin_booking (booking_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS refund_requests (
  id VARCHAR(24) NOT NULL PRIMARY KEY,
  booking_id VARCHAR(24) NOT NULL,
  user_id BIGINT NOT NULL,
  owner_id BIGINT NULL,
  stadium_id VARCHAR(24) NOT NULL,
  payment_id VARCHAR(24) NULL,
  amount_cents BIGINT NOT NULL,
  refunded_cents BIGINT NOT NULL DEFAULT 0,
  reason_code VARCHAR(20) NOT NULL DEFAULT 'other',
  reason_text VARCHAR(300) NOT NULL DEFAULT '',
  status VARCHAR(12) NOT NULL DEFAULT 'pending',
  method VARCHAR(10) NOT NULL DEFAULT '',
  decided_by BIGINT NULL,
  decided_at BIGINT NULL,
  decision_note VARCHAR(300) NOT NULL DEFAULT '',
  gateway_ref VARCHAR(80) NOT NULL DEFAULT '',
  gateway_error VARCHAR(255) NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  processed_at BIGINT NULL,
  -- one open request per booking (partial-index equivalent)
  open_booking VARCHAR(24) GENERATED ALWAYS AS (IF(status IN ('pending','approved','processing'), booking_id, NULL)) VIRTUAL,
  UNIQUE KEY ux_refund_open (open_booking),
  KEY idx_refund_status (status, created_at),
  KEY idx_refund_user (user_id),
  KEY idx_refund_booking (booking_id),
  CONSTRAINT fk_refund_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT fk_refund_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT ck_refund_status CHECK (status IN ('pending','approved','rejected','processing','refunded','failed'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS owner_settlements (
  id VARCHAR(24) NOT NULL PRIMARY KEY,
  owner_id BIGINT NOT NULL,
  period_start CHAR(10) NOT NULL,
  period_end CHAR(10) NOT NULL,
  gross_cents BIGINT NOT NULL,
  commission_cents BIGINT NOT NULL,
  refunds_cents BIGINT NOT NULL,
  net_cents BIGINT NOT NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'draft',
  method VARCHAR(30) NOT NULL DEFAULT '',
  reference VARCHAR(60) NOT NULL DEFAULT '',
  note VARCHAR(200) NOT NULL DEFAULT '',
  created_by BIGINT NULL,
  created_at BIGINT NOT NULL,
  paid_at BIGINT NULL,
  KEY idx_settle_owner (owner_id, created_at),
  CONSTRAINT fk_settle_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT ck_settle_status CHECK (status IN ('draft','pending','paid','cancelled'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS finance_events (
  event_key VARCHAR(120) NOT NULL PRIMARY KEY,
  kind VARCHAR(32) NOT NULL,
  ref VARCHAR(40) NOT NULL DEFAULT '',
  source VARCHAR(10) NOT NULL,
  outcome VARCHAR(40) NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- seed plans (idempotent)
INSERT INTO subscription_plans (id,name,name_ar,price_cents,duration_days,commission_bp,selectable,sort,description,description_en) VALUES
  ('premium','Premium','بريميوم',50000,90,0,1,1,'اشتراك 500 جنيه لكل 90 يومًا — عمولة 0% على كل حجز','EGP 500 every 90 days — 0% commission on every booking'),
  ('free','Free','مجاني',0,0,1000,1,2,'بدون اشتراك — عمولة 10% على كل حجز','No subscription fee — 10% commission on every booking'),
  ('platform','Platform','ملاعب المنصة',0,0,10000,0,9,'ملاعب مملوكة للمنصة (كل المبلغ إيراد للمنصة)','Platform-owned pitches (full amount is platform revenue)')
ON DUPLICATE KEY UPDATE price_cents=VALUES(price_cents), duration_days=VALUES(duration_days), commission_bp=VALUES(commission_bp),
  selectable=VALUES(selectable), sort=VALUES(sort), description=VALUES(description), description_en=VALUES(description_en);
