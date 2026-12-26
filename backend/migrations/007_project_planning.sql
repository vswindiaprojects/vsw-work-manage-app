ALTER TABLE milestones ADD COLUMN owner_id BIGINT UNSIGNED NULL AFTER project_id;
ALTER TABLE milestones ADD KEY ix_milestones_owner (owner_id);
ALTER TABLE milestones ADD CONSTRAINT fk_milestones_owner FOREIGN KEY (owner_id) REFERENCES employees(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS task_recurrences (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  company_id BIGINT UNSIGNED NOT NULL,
  task_id BIGINT UNSIGNED NOT NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  frequency ENUM('daily','weekly','monthly') NOT NULL,
  interval_count SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  days_of_week JSON NULL,
  next_run_date DATE NOT NULL,
  end_date DATE NULL,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id), UNIQUE KEY uq_task_recurrence_task (task_id),
  KEY ix_task_recurrence_due (is_enabled,next_run_date),
  CONSTRAINT fk_task_recurrence_company FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
  CONSTRAINT fk_task_recurrence_task FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
  CONSTRAINT fk_task_recurrence_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT chk_task_recurrence_interval CHECK (interval_count BETWEEN 1 AND 365)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS task_recurrence_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  recurrence_id BIGINT UNSIGNED NOT NULL,
  scheduled_for DATE NOT NULL,
  generated_task_id BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id), UNIQUE KEY uq_recurrence_schedule (recurrence_id,scheduled_for),
  CONSTRAINT fk_recurrence_history_rule FOREIGN KEY (recurrence_id) REFERENCES task_recurrences(id) ON DELETE CASCADE,
  CONSTRAINT fk_recurrence_history_task FOREIGN KEY (generated_task_id) REFERENCES tasks(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
