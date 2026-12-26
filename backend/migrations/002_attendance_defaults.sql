INSERT INTO attendance_settings (company_id)
SELECT id FROM companies
ON DUPLICATE KEY UPDATE company_id = VALUES(company_id);
