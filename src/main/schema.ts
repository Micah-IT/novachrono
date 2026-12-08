export const SCHEMA = `
CREATE TABLE IF NOT EXISTS article_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  parent_id INTEGER REFERENCES article_categories(id) ON DELETE SET NULL,
  description TEXT
);

CREATE TABLE IF NOT EXISTS units (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS packaging (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS articles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  stockable INTEGER NOT NULL DEFAULT 0 CHECK (stockable IN (0, 1)),
  unit_price REAL NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  min_stock REAL NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
  name TEXT NOT NULL,
  description TEXT,
  category_id INTEGER REFERENCES article_categories(id) ON DELETE SET NULL,
  unit_id INTEGER REFERENCES units(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS article_packaging (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  packaging_id INTEGER REFERENCES packaging(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  parent_id INTEGER REFERENCES article_packaging(id) ON DELETE SET NULL,
  quantity_per_parent REAL NOT NULL DEFAULT 1 CHECK (quantity_per_parent > 0),
  base_unit_factor REAL NOT NULL DEFAULT 1 CHECK (base_unit_factor > 0),
  unit_price REAL NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  UNIQUE(article_id, name)
);

CREATE TABLE IF NOT EXISTS article_consumptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  consumed_article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  -- null = unité de base de l'article consommé
  consumed_packaging_id INTEGER REFERENCES article_packaging(id) ON DELETE RESTRICT,
  quantity REAL NOT NULL DEFAULT 1 CHECK (quantity > 0),
  UNIQUE(article_id, consumed_article_id)
);

CREATE INDEX IF NOT EXISTS idx_articles_name ON articles(name);
CREATE INDEX IF NOT EXISTS idx_articles_category ON articles(category_id);
CREATE INDEX IF NOT EXISTS idx_articles_unit ON articles(unit_id);
CREATE INDEX IF NOT EXISTS idx_packaging_article ON article_packaging(article_id);
CREATE INDEX IF NOT EXISTS idx_packaging_parent ON article_packaging(parent_id);
CREATE INDEX IF NOT EXISTS idx_consumptions_article ON article_consumptions(article_id);
CREATE INDEX IF NOT EXISTS idx_consumptions_consumed ON article_consumptions(consumed_article_id);

CREATE TABLE IF NOT EXISTS stock_locations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  occurred_at TEXT NOT NULL DEFAULT (datetime('now')),
  kind TEXT NOT NULL CHECK (kind IN ('in', 'out', 'transfer_in', 'transfer_out', 'adjustment', 'service')),
  article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE RESTRICT,
  location_id INTEGER NOT NULL REFERENCES stock_locations(id) ON DELETE RESTRICT,
  related_location_id INTEGER REFERENCES stock_locations(id) ON DELETE RESTRICT,
  quantity_base REAL NOT NULL CHECK (quantity_base > 0),
  unit_cost_base REAL NOT NULL DEFAULT 0 CHECK (unit_cost_base >= 0),
  total_cost REAL NOT NULL DEFAULT 0 CHECK (total_cost >= 0),
  packaging_id INTEGER REFERENCES article_packaging(id) ON DELETE SET NULL,
  input_quantity REAL,
  reference TEXT,
  reference_locked INTEGER NOT NULL DEFAULT 0 CHECK (reference_locked IN (0, 1)),
  note TEXT,
  group_id TEXT,
  service_article_id INTEGER REFERENCES articles(id) ON DELETE SET NULL,
  service_quantity REAL,
  -- Ligne commerciale à l'origine du mouvement : sert au calcul du coût FIFO
  -- réel (marge) sans dépendre du libellé de la note.
  trade_line_id INTEGER REFERENCES trade_lines(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS stock_layers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  movement_id INTEGER NOT NULL REFERENCES stock_movements(id) ON DELETE RESTRICT,
  article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE RESTRICT,
  location_id INTEGER NOT NULL REFERENCES stock_locations(id) ON DELETE RESTRICT,
  quantity_base_initial REAL NOT NULL CHECK (quantity_base_initial > 0),
  remaining_base REAL NOT NULL CHECK (remaining_base >= 0),
  unit_cost_base REAL NOT NULL CHECK (unit_cost_base >= 0),
  reference TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Prix de vente explicite d'un lot (article + référence) pour un
-- conditionnement donné. packaging_id NULL = unité de base.
-- unit_price = 0 équivaut à « utiliser le prix du catalogue ».
CREATE TABLE IF NOT EXISTS lot_sale_prices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  reference TEXT,
  packaging_id INTEGER REFERENCES article_packaging(id) ON DELETE CASCADE,
  unit_price REAL NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_lot_sale_prices_unique
  ON lot_sale_prices(article_id, COALESCE(reference, ''), COALESCE(packaging_id, 0));
CREATE INDEX IF NOT EXISTS idx_lot_sale_prices_article
  ON lot_sale_prices(article_id, reference);

CREATE TABLE IF NOT EXISTS stock_movement_allocations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  movement_id INTEGER NOT NULL REFERENCES stock_movements(id) ON DELETE RESTRICT,
  layer_id INTEGER NOT NULL REFERENCES stock_layers(id) ON DELETE RESTRICT,
  quantity_base REAL NOT NULL CHECK (quantity_base > 0),
  unit_cost_base REAL NOT NULL CHECK (unit_cost_base >= 0),
  total_cost REAL NOT NULL CHECK (total_cost >= 0)
);

CREATE INDEX IF NOT EXISTS idx_movements_article ON stock_movements(article_id);
CREATE INDEX IF NOT EXISTS idx_movements_location ON stock_movements(location_id);
CREATE INDEX IF NOT EXISTS idx_movements_occurred ON stock_movements(occurred_at);
CREATE INDEX IF NOT EXISTS idx_movements_group ON stock_movements(group_id);
CREATE INDEX IF NOT EXISTS idx_layers_article_location ON stock_layers(article_id, location_id, created_at, id);
CREATE INDEX IF NOT EXISTS idx_layers_reference ON stock_layers(article_id, location_id, reference);
CREATE INDEX IF NOT EXISTS idx_layers_movement ON stock_layers(movement_id);
CREATE INDEX IF NOT EXISTS idx_allocations_movement ON stock_movement_allocations(movement_id);
CREATE INDEX IF NOT EXISTS idx_allocations_layer ON stock_movement_allocations(layer_id);

CREATE TABLE IF NOT EXISTS inventory_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reference TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'in_progress', 'validated', 'cancelled')),
  location_id INTEGER NOT NULL REFERENCES stock_locations(id) ON DELETE RESTRICT,
  scope TEXT NOT NULL DEFAULT 'full' CHECK (scope IN ('full', 'partial')),
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  started_at TEXT,
  validated_at TEXT,
  cancelled_at TEXT
);

CREATE TABLE IF NOT EXISTS inventory_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES inventory_sessions(id) ON DELETE CASCADE,
  article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE RESTRICT,
  location_id INTEGER NOT NULL REFERENCES stock_locations(id) ON DELETE RESTRICT,
  lot_reference TEXT,
  expected_base REAL NOT NULL DEFAULT 0 CHECK (expected_base >= 0),
  counted_base REAL CHECK (counted_base >= 0),
  delta_base REAL,
  unit_cost_base REAL NOT NULL DEFAULT 0 CHECK (unit_cost_base >= 0),
  adjustment_movement_id INTEGER REFERENCES stock_movements(id) ON DELETE SET NULL,
  note TEXT
);

CREATE INDEX IF NOT EXISTS idx_inventory_sessions_location ON inventory_sessions(location_id);
CREATE INDEX IF NOT EXISTS idx_inventory_sessions_status ON inventory_sessions(status);
CREATE INDEX IF NOT EXISTS idx_inventory_lines_session ON inventory_lines(session_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_inventory_lines_unique
  ON inventory_lines(session_id, article_id, location_id, COALESCE(lot_reference, ''));

CREATE TABLE IF NOT EXISTS partners (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('supplier', 'customer', 'both')),
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  address TEXT,
  note TEXT
);

CREATE TABLE IF NOT EXISTS trade_documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reference TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('purchase', 'sale', 'quote', 'purchase_order')),
  partner_id INTEGER REFERENCES partners(id) ON DELETE RESTRICT,
  contact_name TEXT,
  contact_phone TEXT,
  location_id INTEGER NOT NULL REFERENCES stock_locations(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'validated', 'cancelled')),
  date TEXT NOT NULL,
  note TEXT,
  total_amount REAL NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  paid_amount REAL NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'partial', 'paid')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  validated_at TEXT,
  cancelled_at TEXT,
  is_return INTEGER NOT NULL DEFAULT 0 CHECK (is_return IN (0, 1)),
  source_document_id INTEGER REFERENCES trade_documents(id) ON DELETE SET NULL,
  tva_rate REAL NOT NULL DEFAULT 0,
  discount_rate REAL NOT NULL DEFAULT 0,
  discount_amount REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS trade_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER NOT NULL REFERENCES trade_documents(id) ON DELETE CASCADE,
  article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE RESTRICT,
  packaging_id INTEGER REFERENCES article_packaging(id) ON DELETE RESTRICT,
  quantity REAL NOT NULL CHECK (quantity > 0),
  unit_price REAL NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  line_total REAL NOT NULL DEFAULT 0 CHECK (line_total >= 0),
  discount_amount REAL NOT NULL DEFAULT 0,
  discount_rate REAL NOT NULL DEFAULT 0,
  reference TEXT,
  reference_locked INTEGER NOT NULL DEFAULT 0 CHECK (reference_locked IN (0, 1)),
  note TEXT
);

CREATE INDEX IF NOT EXISTS idx_partners_kind ON partners(kind);
CREATE INDEX IF NOT EXISTS idx_trade_documents_kind ON trade_documents(kind);
CREATE INDEX IF NOT EXISTS idx_trade_documents_partner ON trade_documents(partner_id);
CREATE INDEX IF NOT EXISTS idx_trade_documents_status ON trade_documents(status);
CREATE TABLE IF NOT EXISTS trade_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER NOT NULL REFERENCES trade_documents(id) ON DELETE CASCADE,
  amount REAL NOT NULL CHECK (amount > 0),
  paid_at TEXT NOT NULL,
  note TEXT,
  method TEXT NOT NULL DEFAULT 'cash' CHECK (method IN ('cash', 'mobile_money', 'bank_transfer', 'check', 'other')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_trade_lines_document ON trade_lines(document_id);
CREATE INDEX IF NOT EXISTS idx_trade_lines_article ON trade_lines(article_id);
CREATE INDEX IF NOT EXISTS idx_trade_payments_document ON trade_payments(document_id);

CREATE TABLE IF NOT EXISTS cash_days (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_date TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  opening_amount REAL NOT NULL DEFAULT 0 CHECK (opening_amount >= 0),
  opened_at TEXT NOT NULL DEFAULT (datetime('now')),
  opened_by TEXT NOT NULL DEFAULT 'local',
  closing_counted REAL CHECK (closing_counted IS NULL OR closing_counted >= 0),
  closing_theoretical REAL,
  difference REAL,
  closed_at TEXT,
  closed_by TEXT,
  note TEXT,
  closing_note TEXT
);

CREATE TABLE IF NOT EXISTS cash_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  day_id INTEGER NOT NULL REFERENCES cash_days(id) ON DELETE CASCADE,
  occurred_at TEXT NOT NULL DEFAULT (datetime('now')),
  kind TEXT NOT NULL CHECK (kind IN ('in', 'out')),
  amount REAL NOT NULL CHECK (amount > 0),
  reason TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_cash_days_status ON cash_days(status);
CREATE INDEX IF NOT EXISTS idx_cash_days_date ON cash_days(business_date);
CREATE INDEX IF NOT EXISTS idx_cash_movements_day ON cash_movements(day_id);

-- Journal d'audit applicatif : mutations métier importantes, acteur local,
-- résumé lisible et détails JSON bruts.
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  occurred_at TEXT NOT NULL DEFAULT (datetime('now')),
  actor TEXT NOT NULL DEFAULT 'local',
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  summary TEXT NOT NULL,
  details TEXT,
  before_data TEXT,
  after_data TEXT
);

CREATE INDEX IF NOT EXISTS idx_audit_log_occurred ON audit_log(occurred_at);
CREATE INDEX IF NOT EXISTS idx_audit_log_entity ON audit_log(entity, entity_id);

-- Configuration entreprise (singleton, ligne id = 1).
CREATE TABLE IF NOT EXISTS company_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL DEFAULT 'NovaChrono',
  address TEXT,
  phone TEXT,
  email TEXT,
  nif TEXT,
  stat TEXT,
  rcs TEXT,
  logo TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT OR IGNORE INTO company_settings (id, name) VALUES (1, 'NovaChrono');

-- Rôles et utilisateurs. La colonne permissions est un tableau JSON de
-- permissions « module.action ». Les rôles système ne peuvent pas être supprimés.
CREATE TABLE IF NOT EXISTS roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT,
  permissions TEXT NOT NULL DEFAULT '[]',
  is_system INTEGER NOT NULL DEFAULT 0 CHECK (is_system IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_users_role ON users(role_id);
CREATE INDEX IF NOT EXISTS idx_users_active ON users(active);

-- Sessions mémorisées (« se souvenir de moi »), valables 4 heures.
CREATE TABLE IF NOT EXISTS auth_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at INTEGER NOT NULL,
  last_used_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires ON auth_sessions(expires_at);

-- Dépenses et catégories personnalisables.
CREATE TABLE IF NOT EXISTS expense_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT
);

CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  category_id INTEGER NOT NULL REFERENCES expense_categories(id) ON DELETE RESTRICT,
  amount REAL NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL DEFAULT 'cash' CHECK (method IN ('cash', 'mobile_money', 'bank_transfer', 'check', 'other')),
  payee TEXT,
  reference TEXT,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(date);
CREATE INDEX IF NOT EXISTS idx_expenses_category ON expenses(category_id);
CREATE INDEX IF NOT EXISTS idx_expenses_method ON expenses(method);
`;
