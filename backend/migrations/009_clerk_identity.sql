ALTER TABLE users ADD COLUMN clerk_user_id VARCHAR(255) NULL;
ALTER TABLE users ADD UNIQUE KEY uq_users_clerk_user_id (clerk_user_id);
