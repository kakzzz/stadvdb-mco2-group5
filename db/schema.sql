-- Run this on ALL 3 nodes. The schema is the same everywhere (homogeneous DDB).
-- It deletes and recreates the mco2 database, so only run it when starting fresh.

DROP DATABASE IF EXISTS mco2;
CREATE DATABASE mco2;
USE mco2;

-- Main table: one row per bank transaction.
-- Node 1 has all rows. Node 2 has 1993 to 1996. Node 3 has 1997 to 1998.
CREATE TABLE trans (
  trans_id    INT            NOT NULL,
  account_id  INT            NOT NULL,
  trans_date  DATE           NOT NULL,
  type        VARCHAR(30)    NOT NULL,   -- 'Credit', 'Debit (Withdrawal)', 'VYBER'
  amount      DECIMAL(12,2)  NOT NULL,
  balance     DECIMAL(12,2)  NOT NULL,
  PRIMARY KEY (trans_id),
  INDEX idx_account (account_id),
  INDEX idx_date (trans_date)
) ENGINE=InnoDB;

-- Replication log: our own recovery facility (no built-in MySQL replication).
-- When this node makes a change that must be copied to another node, it writes
-- one row here. If the other node is down, the row stays PENDING and is
-- replayed when that node comes back.
CREATE TABLE replication_log (
  log_id       BIGINT       NOT NULL AUTO_INCREMENT,
  txn_id       VARCHAR(36)  NOT NULL,                 -- groups changes from one transaction
  target_node  TINYINT      NOT NULL,                 -- 1, 2, or 3
  operation    ENUM('INSERT','UPDATE','DELETE') NOT NULL,
  trans_id     INT          NOT NULL,
  row_data     JSON         NULL,                     -- full row after the change (NULL for DELETE)
  status       ENUM('PENDING','DONE') NOT NULL DEFAULT 'PENDING',
  created_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  applied_at   DATETIME(3)  NULL,
  PRIMARY KEY (log_id),
  INDEX idx_pending (target_node, status, log_id)
) ENGINE=InnoDB;
