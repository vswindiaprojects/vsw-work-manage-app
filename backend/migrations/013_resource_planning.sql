ALTER TABLE resources
  ADD COLUMN employee_id BIGINT UNSIGNED NULL AFTER company_id;

ALTER TABLE resources
  ADD UNIQUE KEY uq_resources_employee (employee_id),
  ADD CONSTRAINT fk_resources_employee FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE;

ALTER TABLE resource_allocations
  ADD COLUMN task_id BIGINT UNSIGNED NULL AFTER project_id;

ALTER TABLE resource_allocations
  ADD KEY ix_resource_allocations_task (task_id),
  ADD CONSTRAINT fk_resource_allocations_task FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS employee_resource_capacity (
  employee_id BIGINT UNSIGNED NOT NULL,
  company_id BIGINT UNSIGNED NOT NULL,
  weekly_capacity_hours DECIMAL(5,2) NOT NULL DEFAULT 40,
  updated_by BIGINT UNSIGNED NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (employee_id),
  KEY ix_employee_resource_capacity_company (company_id),
  CONSTRAINT fk_employee_resource_capacity_employee FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
  CONSTRAINT fk_employee_resource_capacity_company FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
  CONSTRAINT fk_employee_resource_capacity_user FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT chk_employee_resource_capacity_hours CHECK (weekly_capacity_hours BETWEEN 0 AND 168)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS employee_availability (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  company_id BIGINT UNSIGNED NOT NULL,
  employee_id BIGINT UNSIGNED NOT NULL,
  available_date DATE NOT NULL,
  available_hours DECIMAL(5,2) NOT NULL DEFAULT 8,
  note VARCHAR(500) NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_employee_availability_date (employee_id, available_date),
  KEY ix_employee_availability_company_date (company_id, available_date),
  CONSTRAINT fk_employee_availability_company FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
  CONSTRAINT fk_employee_availability_employee FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
  CONSTRAINT fk_employee_availability_user FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT chk_employee_availability_hours CHECK (available_hours BETWEEN 0 AND 24)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
