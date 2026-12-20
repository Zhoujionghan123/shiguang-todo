CREATE TABLE IF NOT EXISTS users (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  email VARCHAR(254) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL,
  password_hash VARCHAR(60) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at DATETIME(3) NOT NULL,
  UNIQUE KEY users_email_unique (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS task_groups (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  name VARCHAR(50) NOT NULL,
  color CHAR(7) CHARACTER SET ascii NOT NULL,
  KEY task_groups_user (user_id),
  CONSTRAINT task_groups_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tasks (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  title VARCHAR(200) NOT NULL,
  notes TEXT NOT NULL,
  group_id INT UNSIGNED NULL,
  priority ENUM('high', 'medium', 'low') NOT NULL DEFAULT 'medium',
  important BOOLEAN NOT NULL DEFAULT FALSE,
  start_date DATE NULL,
  due_date DATE NULL,
  remind_at DATETIME(3) NULL,
  repeat_rule JSON NULL,
  repeat_parent BIGINT UNSIGNED NULL UNIQUE,
  repeat_edited BOOLEAN NOT NULL DEFAULT FALSE,
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at DATETIME(3) NOT NULL,
  completed_at DATETIME(3) NULL,
  KEY tasks_user (user_id, id),
  KEY tasks_group (group_id),
  KEY tasks_remind (remind_at),
  CONSTRAINT tasks_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT tasks_group_fk FOREIGN KEY (group_id) REFERENCES task_groups(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sessions (
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  KEY sessions_user (user_id),
  KEY sessions_expiry (expires_at),
  CONSTRAINT sessions_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS wechat_identities (
  openid VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL,
  UNIQUE KEY wechat_identities_user (user_id),
  CONSTRAINT wechat_identities_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS wechat_tickets (
  ticket_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  openid VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  KEY wechat_tickets_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sync_revisions (
  user_id INT UNSIGNED NOT NULL PRIMARY KEY,
  revision BIGINT UNSIGNED NOT NULL,
  CONSTRAINT sync_revisions_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS wechat_reminders (
  task_id INT UNSIGNED NOT NULL PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  openid VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  utc_offset SMALLINT NOT NULL,
  revision BIGINT UNSIGNED NOT NULL DEFAULT 1,
  KEY wechat_reminders_user (user_id),
  CONSTRAINT wechat_reminders_task_fk FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
  CONSTRAINT wechat_reminders_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS task_submissions (
  user_id INT UNSIGNED NOT NULL,
  request_id VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  payload_hash CHAR(64) CHARACTER SET ascii NOT NULL,
  task_id INT UNSIGNED NOT NULL,
  PRIMARY KEY (user_id, request_id),
  CONSTRAINT submissions_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT submissions_task_fk FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS teams (
 id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 owner INT UNSIGNED NOT NULL,
 name VARCHAR(50) NOT NULL,
 invite CHAR(64) UNIQUE,
 expires DATETIME NULL,
 FOREIGN KEY(owner) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS team_members (
 team INT UNSIGNED NOT NULL,
 member_id INT UNSIGNED NOT NULL,
 PRIMARY KEY(team,member_id),
 FOREIGN KEY(team) REFERENCES teams(id) ON DELETE CASCADE,
 FOREIGN KEY(member_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS team_items (
 id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 team INT UNSIGNED NOT NULL,
 title VARCHAR(200) NOT NULL,
 assignee INT UNSIGNED NULL,
 done BOOLEAN NOT NULL DEFAULT FALSE,
 FOREIGN KEY(team) REFERENCES teams(id) ON DELETE CASCADE,
 FOREIGN KEY(assignee) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS team_events (
 id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 team INT UNSIGNED NOT NULL,
 item INT UNSIGNED NULL,
 actor INT UNSIGNED NOT NULL,
 message VARCHAR(600) NOT NULL,
 created DATETIME NOT NULL,
 FOREIGN KEY(team) REFERENCES teams(id) ON DELETE CASCADE,
 FOREIGN KEY(actor) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
