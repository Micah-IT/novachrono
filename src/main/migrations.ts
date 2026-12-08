import type { DatabaseSync } from "node:sqlite";

/**
 * Migrations versionnées.
 *
 * Chaque migration est jouée une seule fois, dans une transaction, et son
 * numéro est enregistré dans `schema_migrations`. Une sauvegarde est demandée
 * à l'appelant avant toute migration en attente.
 */

export interface MigrateOptions {
  /** Script SQL de création complet (CREATE TABLE IF NOT EXISTS...). */
  schema: string;
  /** Crée une sauvegarde et retourne son chemin, ou null si inutile. */
  backup?: (label: string) => string | null;
}

export interface MigrateResult {
  applied: string[];
  backupPath: string | null;
}

interface Migration {
  version: number;
  name: string;
  up: (db: DatabaseSync, schema: string) => void;
}

function tableColumns(db: DatabaseSync, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return new Set(rows.map((row) => row.name));
}

const migrations: Migration[] = [
  {
    version: 1,
    name: "schema-initial",
    up: (db, schema) => {
      db.exec(schema);
    },
  },
  {
    version: 2,
    name: "articles-stock-fields",
    up: (db) => {
      const columns = tableColumns(db, "articles");
      const hasKind = columns.has("kind");

      if (!columns.has("stockable")) {
        db.exec("ALTER TABLE articles ADD COLUMN stockable INTEGER NOT NULL DEFAULT 0");
        if (hasKind) {
          db.exec("UPDATE articles SET stockable = 1 WHERE kind = 'product'");
        }
      }
      if (!columns.has("unit_price")) {
        db.exec("ALTER TABLE articles ADD COLUMN unit_price REAL NOT NULL DEFAULT 0");
      }
      if (!columns.has("min_stock")) {
        db.exec("ALTER TABLE articles ADD COLUMN min_stock REAL NOT NULL DEFAULT 0");
      }
      if (hasKind) {
        db.exec("ALTER TABLE articles DROP COLUMN kind");
      }
    },
  },
  {
    version: 3,
    name: "consumption-packaging-level",
    up: (db) => {
      const columns = tableColumns(db, "article_consumptions");
      if (!columns.has("consumed_packaging_id")) {
        db.exec(`
          ALTER TABLE article_consumptions
          ADD COLUMN consumed_packaging_id INTEGER
          REFERENCES article_packaging(id) ON DELETE RESTRICT
        `);
      }
      // L'index est créé ici, pas dans SCHEMA : sur une base existante la
      // colonne n'existe qu'après cet ALTER.
      db.exec(
        "CREATE INDEX IF NOT EXISTS idx_consumptions_packaging ON article_consumptions(consumed_packaging_id)",
      );
    },
  },
  {
    version: 4,
    name: "stock-fifo",
    up: (db, schema) => {
      // Tables FIFO ajoutées après coup : rejouer le schéma complet est sûr,
      // toutes les créations sont en IF NOT EXISTS.
      db.exec(schema);
    },
  },
  {
    version: 5,
    name: "stock-lots",
    up: (db) => {
      const movementColumns = tableColumns(db, "stock_movements");
      if (!movementColumns.has("reference_locked")) {
        db.exec(
          "ALTER TABLE stock_movements ADD COLUMN reference_locked INTEGER NOT NULL DEFAULT 0 CHECK (reference_locked IN (0, 1))",
        );
      }

      const layerColumns = tableColumns(db, "stock_layers");
      if (!layerColumns.has("reference")) {
        db.exec("ALTER TABLE stock_layers ADD COLUMN reference TEXT");
        // Les couches existantes reprennent la référence du mouvement qui les a
        // créées, afin que le premier rejeu FIFO conserve les lots connus.
        db.exec(`
          UPDATE stock_layers
          SET reference = (
            SELECT reference FROM stock_movements
            WHERE stock_movements.id = stock_layers.movement_id
          )
        `);
      }

      db.exec(
        "CREATE INDEX IF NOT EXISTS idx_layers_reference ON stock_layers(article_id, location_id, reference)",
      );
    },
  },
  {
    version: 6,
    name: "inventory-sessions",
    up: (db, schema) => {
      db.exec(schema);
    },
  },
  {
    version: 7,
    name: "trade-documents",
    up: (db, schema) => {
      db.exec(schema);
    },
  },
  {
    version: 8,
    name: "trade-line-reference",
    up: (db) => {
      const columns = tableColumns(db, "trade_lines");
      if (!columns.has("reference")) {
        db.exec("ALTER TABLE trade_lines ADD COLUMN reference TEXT");
      }
      if (!columns.has("reference_locked")) {
        db.exec(
          "ALTER TABLE trade_lines ADD COLUMN reference_locked INTEGER NOT NULL DEFAULT 0 CHECK (reference_locked IN (0, 1))",
        );
      }
    },
  },
  {
    version: 9,
    name: "trade-contact-and-optional-client",
    up: (db) => {
      const columns = tableColumns(db, "trade_documents");
      if (
        columns.has("contact_name") &&
        columns.has("contact_phone") &&
        columns.has("paid_amount") &&
        columns.has("payment_status")
      ) {
        return;
      }

      db.exec("PRAGMA defer_foreign_keys = ON");

      db.exec(`
        CREATE TABLE trade_documents_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          reference TEXT NOT NULL UNIQUE,
          kind TEXT NOT NULL CHECK (kind IN ('purchase', 'sale')),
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
          cancelled_at TEXT
        )
      `);
      db.exec(`
        INSERT INTO trade_documents_new (
          id, reference, kind, partner_id, contact_name, contact_phone, location_id,
          status, date, note, total_amount, paid_amount, payment_status, created_at, validated_at, cancelled_at
        )
        SELECT
          id, reference, kind, partner_id, NULL, NULL, location_id,
          status, date, note, total_amount, 0, 'unpaid', created_at, validated_at, cancelled_at
        FROM trade_documents
      `);

      db.exec("ALTER TABLE trade_lines RENAME TO trade_lines_backup");
      db.exec("DROP TABLE trade_documents");
      db.exec("ALTER TABLE trade_documents_new RENAME TO trade_documents");

      db.exec(`
        CREATE TABLE trade_lines (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          document_id INTEGER NOT NULL REFERENCES trade_documents(id) ON DELETE CASCADE,
          article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE RESTRICT,
          packaging_id INTEGER REFERENCES article_packaging(id) ON DELETE RESTRICT,
          quantity REAL NOT NULL CHECK (quantity > 0),
          unit_price REAL NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
          line_total REAL NOT NULL DEFAULT 0 CHECK (line_total >= 0),
          reference TEXT,
          reference_locked INTEGER NOT NULL DEFAULT 0 CHECK (reference_locked IN (0, 1)),
          note TEXT
        )
      `);
      db.exec(`
        INSERT INTO trade_lines (
          id, document_id, article_id, packaging_id, quantity, unit_price, line_total, reference, reference_locked, note
        )
        SELECT
          id, document_id, article_id, packaging_id, quantity, unit_price, line_total, reference, reference_locked, note
        FROM trade_lines_backup
      `);
      db.exec("DROP TABLE trade_lines_backup");

      db.exec("CREATE INDEX IF NOT EXISTS idx_trade_documents_kind ON trade_documents(kind)");
      db.exec(
        "CREATE INDEX IF NOT EXISTS idx_trade_documents_partner ON trade_documents(partner_id)",
      );
      db.exec("CREATE INDEX IF NOT EXISTS idx_trade_documents_status ON trade_documents(status)");
      db.exec("CREATE INDEX IF NOT EXISTS idx_trade_lines_document ON trade_lines(document_id)");
      db.exec("CREATE INDEX IF NOT EXISTS idx_trade_lines_article ON trade_lines(article_id)");
    },
  },
  {
    version: 10,
    name: "trade-payments",
    up: (db, schema) => {
      db.exec(schema);
    },
  },
  {
    version: 11,
    name: "trade-movement-dates",
    up: (db) => {
      // Les mouvements d'achat/vente étaient datés à 23:59:59, ce qui pouvait
      // les placer dans le futur. On recale ceux qui sont encore à venir sur
      // l'heure réelle de validation du document.
      db.exec(`
        UPDATE stock_movements
        SET occurred_at = (
          SELECT td.validated_at
          FROM trade_documents td
          WHERE td.status = 'validated'
            AND td.validated_at IS NOT NULL
            AND stock_movements.note = (
              CASE td.kind WHEN 'purchase' THEN 'Achat ' ELSE 'Vente ' END
            ) || td.reference
        )
        WHERE occurred_at > datetime('now')
          AND (note LIKE 'Achat %' OR note LIKE 'Vente %')
          AND EXISTS (
            SELECT 1
            FROM trade_documents td
            WHERE td.status = 'validated'
              AND td.validated_at IS NOT NULL
              AND stock_movements.note = (
                CASE td.kind WHEN 'purchase' THEN 'Achat ' ELSE 'Vente ' END
              ) || td.reference
          )
      `);
    },
  },
  {
    version: 12,
    name: "packaging-sale-price",
    up: (db) => {
      const columns = tableColumns(db, "article_packaging");
      if (columns.has("unit_price")) return;
      db.exec(
        "ALTER TABLE article_packaging ADD COLUMN unit_price REAL NOT NULL DEFAULT 0 CHECK (unit_price >= 0)",
      );
    },
  },
  {
    version: 13,
    name: "lot-sale-prices",
    up: (db) => {
      db.exec(`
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
      `);
    },
  },
  {
    version: 14,
    name: "audit-log",
    up: (db) => {
      db.exec(`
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
      `);
    },
  },
  {
    version: 15,
    name: "audit-before-after",
    up: (db) => {
      const columns = new Set(
        (db.prepare("PRAGMA table_info(audit_log)").all() as { name: string }[]).map(
          (column) => column.name,
        ),
      );
      if (!columns.has("before_data")) {
        db.exec("ALTER TABLE audit_log ADD COLUMN before_data TEXT");
      }
      if (!columns.has("after_data")) {
        db.exec("ALTER TABLE audit_log ADD COLUMN after_data TEXT");
      }
    },
  },
  {
    version: 16,
    name: "cash-days",
    up: (db) => {
      db.exec(`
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
      `);
    },
  },
  {
    version: 17,
    name: "company-settings",
    up: (db) => {
      db.exec(`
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
      `);
    },
  },
  {
    version: 18,
    name: "auth-users-roles",
    up: (db) => {
      db.exec(`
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
      `);
    },
  },
  {
    version: 19,
    name: "trade-returns-and-payment-method",
    up: (db) => {
      const tradeCols = tableColumns(db, "trade_documents");
      if (tradeCols.size > 0) {
        if (!tradeCols.has("is_return")) {
          db.exec(
            "ALTER TABLE trade_documents ADD COLUMN is_return INTEGER NOT NULL DEFAULT 0 CHECK (is_return IN (0, 1))",
          );
        }
        if (!tradeCols.has("source_document_id")) {
          db.exec(
            "ALTER TABLE trade_documents ADD COLUMN source_document_id INTEGER REFERENCES trade_documents(id) ON DELETE SET NULL",
          );
        }
        db.exec(
          "CREATE INDEX IF NOT EXISTS idx_trade_documents_source ON trade_documents(source_document_id)",
        );
      }
      const payCols = tableColumns(db, "trade_payments");
      if (payCols.size > 0 && !payCols.has("method")) {
        db.exec(
          "ALTER TABLE trade_payments ADD COLUMN method TEXT NOT NULL DEFAULT 'cash' CHECK (method IN ('cash', 'mobile_money', 'bank_transfer', 'check', 'other'))",
        );
      }
    },
  },
  {
    version: 20,
    name: "expenses",
    up: (db) => {
      db.exec(`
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
      `);
    },
  },
  {
    version: 21,
    name: "auth-sessions",
    up: (db) => {
      db.exec(`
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
      `);
    },
  },
  {
    version: 22,
    name: "commercial-documents-quotes",
    up: (db) => {
      const tradeColumns = tableColumns(db, "trade_documents");
      const tradeLinesColumns = tableColumns(db, "trade_lines");
      if (tradeColumns.size === 0) {
        // Base partielle (tests) : aucun document commercial n'existe encore.
        return;
      }
      const needsRebuild = !tradeColumns.has("tva_rate");
      if (needsRebuild) {
        db.exec("ALTER TABLE trade_documents ADD COLUMN tva_rate REAL NOT NULL DEFAULT 0");
      }
      if (!tradeLinesColumns.has("discount_amount")) {
        db.exec("ALTER TABLE trade_lines ADD COLUMN discount_amount REAL NOT NULL DEFAULT 0");
      }
      // Sur une base fraîche, le schéma de base contient déjà les nouveaux kinds.
      if (!needsRebuild) {
        return;
      }
      db.exec("PRAGMA defer_foreign_keys = ON");
      db.exec(`
        CREATE TABLE trade_documents_new (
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
          tva_rate REAL NOT NULL DEFAULT 0
        )
      `);
      db.exec(`
        INSERT INTO trade_documents_new (
          id, reference, kind, partner_id, contact_name, contact_phone, location_id,
          status, date, note, total_amount, paid_amount, payment_status, created_at, validated_at, cancelled_at,
          is_return, source_document_id, tva_rate
        )
        SELECT
          id, reference, kind, partner_id, contact_name, contact_phone, location_id,
          status, date, note, total_amount, paid_amount, payment_status, created_at, validated_at, cancelled_at,
          is_return, source_document_id, tva_rate
        FROM trade_documents
      `);
      db.exec("ALTER TABLE trade_lines RENAME TO trade_lines_backup");
      db.exec("DROP TABLE trade_documents");
      db.exec("ALTER TABLE trade_documents_new RENAME TO trade_documents");
      db.exec(`
        CREATE TABLE trade_lines (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          document_id INTEGER NOT NULL REFERENCES trade_documents(id) ON DELETE CASCADE,
          article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE RESTRICT,
          packaging_id INTEGER REFERENCES article_packaging(id) ON DELETE RESTRICT,
          quantity REAL NOT NULL CHECK (quantity > 0),
          unit_price REAL NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
          line_total REAL NOT NULL DEFAULT 0 CHECK (line_total >= 0),
          discount_amount REAL NOT NULL DEFAULT 0,
          reference TEXT,
          reference_locked INTEGER NOT NULL DEFAULT 0 CHECK (reference_locked IN (0, 1)),
          note TEXT
        )
      `);
      db.exec(`
        INSERT INTO trade_lines (
          id, document_id, article_id, packaging_id, quantity, unit_price, line_total, discount_amount, reference, reference_locked, note
        )
        SELECT
          id, document_id, article_id, packaging_id, quantity, unit_price, line_total, discount_amount, reference, reference_locked, note
        FROM trade_lines_backup
      `);
      db.exec("DROP TABLE trade_lines_backup");
      db.exec("CREATE INDEX IF NOT EXISTS idx_trade_documents_kind ON trade_documents(kind)");
      db.exec(
        "CREATE INDEX IF NOT EXISTS idx_trade_documents_partner ON trade_documents(partner_id)",
      );
      db.exec("CREATE INDEX IF NOT EXISTS idx_trade_documents_status ON trade_documents(status)");
      db.exec("CREATE INDEX IF NOT EXISTS idx_trade_lines_document ON trade_lines(document_id)");
      db.exec("CREATE INDEX IF NOT EXISTS idx_trade_lines_article ON trade_lines(article_id)");
    },
  },
  {
    version: 23,
    name: "trade-line-and-global-discounts",
    up: (db) => {
      if (tableColumns(db, "trade_documents").size === 0) {
        // Base partielle (tests) : aucun document commercial n'existe encore.
        return;
      }
      const tradeColumns = tableColumns(db, "trade_documents");
      if (!tradeColumns.has("discount_rate")) {
        db.exec("ALTER TABLE trade_documents ADD COLUMN discount_rate REAL NOT NULL DEFAULT 0");
      }
      if (!tradeColumns.has("discount_amount")) {
        db.exec("ALTER TABLE trade_documents ADD COLUMN discount_amount REAL NOT NULL DEFAULT 0");
      }
      const lineColumns = tableColumns(db, "trade_lines");
      if (lineColumns.size > 0 && !lineColumns.has("discount_rate")) {
        db.exec("ALTER TABLE trade_lines ADD COLUMN discount_rate REAL NOT NULL DEFAULT 0");
      }
    },
  },
  {
    version: 24,
    name: "trade-line-cost-link",
    up: (db) => {
      const columns = tableColumns(db, "stock_movements");
      if (columns.size === 0) {
        // Base partielle (tests) : le journal de stock n'existe pas encore.
        return;
      }
      if (!columns.has("trade_line_id")) {
        db.exec(
          "ALTER TABLE stock_movements ADD COLUMN trade_line_id INTEGER REFERENCES trade_lines(id) ON DELETE SET NULL",
        );
      }
      db.exec(
        "CREATE INDEX IF NOT EXISTS idx_movements_trade_line ON stock_movements(trade_line_id)",
      );
    },
  },
];

export function migrate(db: DatabaseSync, options: MigrateOptions): MigrateResult {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  const appliedRows = db.prepare("SELECT version FROM schema_migrations").all() as {
    version: number;
  }[];
  const appliedVersions = new Set(appliedRows.map((row) => Number(row.version)));

  const pending = migrations.filter((migration) => !appliedVersions.has(migration.version));
  if (pending.length === 0) {
    return { applied: [], backupPath: null };
  }

  const backupPath = options.backup?.("pre-migration") ?? null;
  const applied: string[] = [];

  for (const migration of pending) {
    db.exec("BEGIN IMMEDIATE");
    try {
      migration.up(db, options.schema);
      db.prepare("INSERT INTO schema_migrations (version, name) VALUES (?, ?)").run(
        migration.version,
        migration.name,
      );
      db.exec("COMMIT");
      applied.push(migration.name);
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  return { applied, backupPath };
}
