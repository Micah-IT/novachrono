import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { listAudit, writeAudit } from "../src/main/audit.ts";

const SCHEMA = readFileSync(new URL("../src/main/schema.ts", import.meta.url), "utf8").match(
  /`([\s\S]*?)`/,
)?.[1];
if (!SCHEMA) throw new Error("SCHEMA introuvable dans schema.ts");

function createDb() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(SCHEMA);
  return db;
}

test("le journal d'audit conserve acteur, action, entité et détails", () => {
  const db = createDb();
  writeAudit(db, {
    action: "create",
    entity: "articles",
    entity_id: 12,
    summary: "Création article #12",
    details: { name: "Papier", stockable: true },
    before: null,
    after: { name: "Papier", stockable: true },
  });

  const [entry] = listAudit(db);
  assert.equal(entry.actor, "local");
  assert.equal(entry.action, "create");
  assert.equal(entry.entity, "articles");
  assert.equal(entry.entity_id, "12");
  assert.equal(entry.summary, "Création article #12");
  assert.deepEqual(JSON.parse(entry.details), { name: "Papier", stockable: true });
  assert.equal(entry.before_data, null);
  assert.deepEqual(JSON.parse(entry.after_data), { name: "Papier", stockable: true });
  assert.ok(entry.occurred_at);
  db.close();
});

test("le journal d'audit est trié du plus récent au plus ancien", () => {
  const db = createDb();
  for (let index = 1; index <= 3; index += 1) {
    writeAudit(db, {
      action: "update",
      entity: "articles",
      entity_id: index,
      summary: `Modification ${index}`,
    });
  }

  assert.deepEqual(
    listAudit(db).map((entry) => entry.entity_id),
    ["3", "2", "1"],
  );
  db.close();
});

test("la limite du journal est bornée et l'acteur vide devient local", () => {
  const db = createDb();
  for (let index = 0; index < 5; index += 1) {
    writeAudit(db, {
      actor: "   ",
      action: "update",
      entity: "articles",
      summary: `Ligne ${index}`,
    });
  }

  assert.equal(listAudit(db, -3).length, 1);
  assert.equal(listAudit(db, 2).length, 2);
  assert.equal(listAudit(db, 10_000).length, 5);
  assert.equal(listAudit(db)[0].actor, "local");
  assert.equal(listAudit(db)[0].entity_id, null);
  db.close();
});
