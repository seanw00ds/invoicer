-- Acme Supplies Invoicer schema.

CREATE TABLE IF NOT EXISTS clients (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  address       TEXT NOT NULL,
  email         TEXT NOT NULL,
  contact_name  TEXT,
  rate          REAL NOT NULL,
  default_days  TEXT NOT NULL,   -- weekday indices, 0=Sun. "2,4" = Tue + Thu
  default_start INTEGER NOT NULL, -- minutes from midnight
  default_end   INTEGER NOT NULL,
  active        INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS invoices (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  number     INTEGER NOT NULL UNIQUE,
  client_id  TEXT NOT NULL REFERENCES clients(id),
  status     TEXT NOT NULL CHECK (status IN ('proposed', 'sent', 'skipped')),
  week_start TEXT NOT NULL,          -- ISO date of the Monday
  issue_date TEXT,
  total      REAL NOT NULL DEFAULT 0,
  sent_at    TEXT,
  chat_id    TEXT,
  message_id INTEGER,                -- Telegram message being edited in place
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS invoice_days (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  work_date  TEXT NOT NULL,
  start_min  INTEGER NOT NULL,
  end_min    INTEGER NOT NULL,
  hours      REAL NOT NULL,
  rate       REAL NOT NULL,
  label      TEXT,
  UNIQUE (invoice_id, work_date)
);

CREATE TABLE IF NOT EXISTS adjustments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id  INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  amount      REAL NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices (status);
CREATE INDEX IF NOT EXISTS idx_days_invoice ON invoice_days (invoice_id);

-- Seed. Replace with your own client and rate.
INSERT OR IGNORE INTO clients
  (id, name, address, email, contact_name, rate, default_days, default_start, default_end)
VALUES
  ('acme-supplies', 'Acme Supplies', '12 Example Rd, Sampletown NSW 2000',
   'office@example.com', 'Alex', 50.0, '2,4', 480, 960);

-- Numbering continues from the last hand-made invoice (#62).
INSERT OR IGNORE INTO invoices (number, client_id, status, week_start, total, sent_at)
VALUES (62, 'acme-supplies', 'sent', '2026-07-27', 1500.0, '2026-07-31');
