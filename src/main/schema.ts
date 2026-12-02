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
`;
