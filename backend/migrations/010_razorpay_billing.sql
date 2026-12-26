CREATE TABLE IF NOT EXISTS billing_plans (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  plan_key VARCHAR(80) NOT NULL,
  name VARCHAR(120) NOT NULL,
  description VARCHAR(1000) NULL,
  amount_paise BIGINT UNSIGNED NOT NULL,
  billing_interval ENUM('monthly','yearly') NOT NULL,
  razorpay_plan_id VARCHAR(100) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_billing_plans_key (plan_key),
  UNIQUE KEY uq_billing_plans_razorpay_id (razorpay_plan_id),
  KEY ix_billing_plans_active (is_active,billing_interval),
  CONSTRAINT fk_billing_plans_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT chk_billing_plan_amount CHECK (amount_paise > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS company_subscriptions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  company_id BIGINT UNSIGNED NOT NULL,
  plan_id BIGINT UNSIGNED NOT NULL,
  razorpay_subscription_id VARCHAR(100) NOT NULL,
  status ENUM('created','authenticated','active','past_due','cancelled','completed') NOT NULL DEFAULT 'created',
  current_period_start DATETIME NULL,
  current_period_end DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_company_subscription_provider (razorpay_subscription_id),
  KEY ix_company_subscription_current (company_id,status,updated_at),
  CONSTRAINT fk_company_subscriptions_company FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
  CONSTRAINT fk_company_subscriptions_plan FOREIGN KEY (plan_id) REFERENCES billing_plans(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS client_invoices (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  company_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  project_id BIGINT UNSIGNED NULL,
  invoice_number VARCHAR(64) NOT NULL,
  description VARCHAR(2000) NOT NULL,
  amount_paise BIGINT UNSIGNED NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'INR',
  due_date DATE NULL,
  status ENUM('draft','sent','paid','void') NOT NULL DEFAULT 'sent',
  created_by BIGINT UNSIGNED NOT NULL,
  paid_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_client_invoice_number (company_id,invoice_number),
  KEY ix_client_invoice_company_status (company_id,status,due_date),
  KEY ix_client_invoice_client_status (client_id,status,due_date),
  CONSTRAINT fk_client_invoices_company FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
  CONSTRAINT fk_client_invoices_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
  CONSTRAINT fk_client_invoices_project FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL,
  CONSTRAINT fk_client_invoices_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT chk_client_invoice_amount CHECK (amount_paise > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS billing_payments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  company_id BIGINT UNSIGNED NOT NULL,
  invoice_id BIGINT UNSIGNED NULL,
  subscription_id BIGINT UNSIGNED NULL,
  payment_type ENUM('invoice','subscription') NOT NULL,
  razorpay_order_id VARCHAR(100) NULL,
  razorpay_subscription_id VARCHAR(100) NULL,
  razorpay_payment_id VARCHAR(100) NULL,
  amount_paise BIGINT UNSIGNED NOT NULL,
  status ENUM('created','authorized','captured','failed','refunded') NOT NULL DEFAULT 'created',
  signature_verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_billing_payment_order (razorpay_order_id),
  UNIQUE KEY uq_billing_payment_payment (razorpay_payment_id),
  KEY ix_billing_payments_company_status (company_id,status,created_at),
  CONSTRAINT fk_billing_payments_company FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
  CONSTRAINT fk_billing_payments_invoice FOREIGN KEY (invoice_id) REFERENCES client_invoices(id) ON DELETE RESTRICT,
  CONSTRAINT fk_billing_payments_subscription FOREIGN KEY (subscription_id) REFERENCES company_subscriptions(id) ON DELETE RESTRICT,
  CONSTRAINT chk_billing_payment_parent CHECK ((payment_type='invoice' AND invoice_id IS NOT NULL) OR (payment_type='subscription' AND subscription_id IS NOT NULL)),
  CONSTRAINT chk_billing_payment_amount CHECK (amount_paise > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS billing_webhook_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  razorpay_event_id VARCHAR(100) NOT NULL,
  event_type VARCHAR(100) NOT NULL,
  received_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_billing_webhook_event (razorpay_event_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
