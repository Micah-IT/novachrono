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
];

export function migrate(db: DatabaseSync, options: MigrateOptions): MigrateResult {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  const appliedRows = db
    .prepare("SELECT version FROM schema_migrations")
    .all() as { version: number }[];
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
