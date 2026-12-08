import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
  changeOwnPassword,
  clearPersistentSessions,
  createPersistentSession,
  createRole,
  createUser,
  currentUser,
  ensureAuthSeed,
  getAuthStatus,
  hasPermission,
  listRoles,
  listUsers,
  login,
  logout,
  removeRole,
  removeUser,
  requirePermission,
  resumePersistentSession,
  setupAdmin,
  updateRole,
  updateUser,
} from "../src/main/auth.ts";

const SCHEMA = readFileSync(new URL("../src/main/schema.ts", import.meta.url), "utf8").match(
  /`([\s\S]*?)`/,
)?.[1];
if (!SCHEMA) throw new Error("SCHEMA introuvable dans schema.ts");

function createDb() {
  logout();
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(SCHEMA);
  return db;
}

function roleId(db, name) {
  return db.prepare("SELECT id FROM roles WHERE name = ?").get(name).id;
}

function setupAdminAccount(db) {
  return setupAdmin(db, {
    username: "admin",
    full_name: "Administrateur",
    password: "secret123",
  });
}

test("premier démarrage : création du compte administrateur", () => {
  const db = createDb();
  assert.equal(getAuthStatus(db).needs_setup, true);

  const admin = setupAdminAccount(db);
  assert.equal(admin.username, "admin");
  assert.equal(admin.role_name, "Administrateur");
  assert.equal(admin.permissions.length, listRoles(db)[0].permissions.length);
  assert.equal(currentUser()?.id, admin.id);

  const status = getAuthStatus(db);
  assert.equal(status.needs_setup, false);
  assert.equal(status.user?.username, "admin");

  assert.throws(() => setupAdminAccount(db), /existe déjà/);
  db.close();
});

test("mot de passe stocké haché, connexion et déconnexion", () => {
  const db = createDb();
  setupAdminAccount(db);
  const row = db
    .prepare("SELECT password_hash, password_salt FROM users WHERE username = 'admin'")
    .get();
  assert.notEqual(row.password_hash, "secret123");
  assert.ok(row.password_salt.length > 0);

  logout();
  assert.equal(currentUser(), null);
  assert.throws(() => login(db, { username: "admin", password: "mauvais" }), /incorrect/);
  assert.equal(currentUser(), null);

  const admin = login(db, { username: "admin", password: "secret123" });
  assert.equal(admin.username, "admin");
  assert.equal(currentUser()?.id, admin.id);

  logout();
  assert.equal(currentUser(), null);
  db.close();
});

test("changer son propre mot de passe", () => {
  const db = createDb();
  setupAdminAccount(db);

  assert.throws(
    () =>
      changeOwnPassword(db, {
        current_password: "mauvais",
        new_password: "nouveau123",
      }),
    /actuel est incorrect/,
  );
  assert.throws(
    () =>
      changeOwnPassword(db, {
        current_password: "secret123",
        new_password: "court",
      }),
    /au moins 6 caractères/,
  );
  assert.throws(
    () =>
      changeOwnPassword(db, {
        current_password: "secret123",
        new_password: "secret123",
      }),
    /différent/,
  );

  changeOwnPassword(db, { current_password: "secret123", new_password: "nouveau123" });
  const entry = db
    .prepare("SELECT summary FROM audit_log WHERE summary LIKE 'Changement du mot de passe%'")
    .get();
  assert.match(entry.summary, /admin/);

  logout();
  assert.throws(
    () =>
      changeOwnPassword(db, {
        current_password: "nouveau123",
        new_password: "encore123",
      }),
    /connecter/,
  );
  assert.throws(() => login(db, { username: "admin", password: "secret123" }), /incorrect/);
  const admin = login(db, { username: "admin", password: "nouveau123" });
  assert.equal(admin.username, "admin");
  db.close();
});

test("session mémorisée valable quatre heures", () => {
  const db = createDb();
  const admin = setupAdminAccount(db);

  const session = createPersistentSession(db, admin.id, 4 * 60 * 60 * 1000);
  assert.ok(session.token.length > 20);
  const stored = db.prepare("SELECT token_hash FROM auth_sessions WHERE user_id = ?").get(admin.id);
  assert.notEqual(stored.token_hash, session.token);

  logout();
  assert.equal(currentUser(), null);
  const resumed = resumePersistentSession(db, session.token);
  assert.equal(resumed?.username, "admin");

  // Un jeton inconnu ne restaure rien.
  logout();
  assert.equal(resumePersistentSession(db, "jeton-invalide"), null);

  // Un jeton expiré est refusé et supprimé.
  const expired = createPersistentSession(db, admin.id, -1);
  assert.equal(resumePersistentSession(db, expired.token), null);
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM auth_sessions WHERE expires_at <= ?").get(Date.now()).n,
    0,
  );

  // La déconnexion complète invalide le jeton mémorisé.
  const fresh = createPersistentSession(db, admin.id, 4 * 60 * 60 * 1000);
  clearPersistentSessions(db, admin.id);
  assert.equal(resumePersistentSession(db, fresh.token), null);
  db.close();
});

test("gestion des comptes réservée à la permission users.manage", () => {
  const db = createDb();
  setupAdminAccount(db);

  const cashierRole = roleId(db, "Caissier");
  createUser(db, {
    username: "caisse",
    full_name: "Caissière",
    role_id: cashierRole,
    password: "secret123",
  });

  logout();
  login(db, { username: "caisse", password: "secret123" });
  assert.equal(currentUser()?.role_name, "Caissier");
  assert.equal(hasPermission("users.manage"), false);
  assert.throws(
    () =>
      createUser(db, {
        username: "intrus",
        full_name: "Intrus",
        role_id: cashierRole,
        password: "secret123",
      }),
    /Accès refusé/,
  );

  logout();
  login(db, { username: "admin", password: "secret123" });
  assert.equal(hasPermission("users.manage"), true);
  assert.equal(listUsers(db).length, 2);
  db.close();
});

test("un utilisateur ne peut ni se désactiver ni se supprimer", () => {
  const db = createDb();
  const admin = setupAdminAccount(db);

  assert.throws(() => updateUser(db, admin.id, { active: 0 }), /désactiver votre propre compte/);
  assert.throws(() => removeUser(db, admin.id), /supprimer votre propre compte/);
  db.close();
});

test("il doit toujours rester un gestionnaire de comptes actif", () => {
  const db = createDb();
  const admin = setupAdminAccount(db);
  const cashierRole = roleId(db, "Caissier");

  const second = createUser(db, {
    username: "second",
    full_name: "Second",
    role_id: roleId(db, "Administrateur"),
    password: "secret123",
  });
  // Rétrograder le second administrateur reste possible car admin demeure.
  updateUser(db, second.id, { role_id: cashierRole });

  // Rétrograder le dernier gestionnaire est refusé.
  assert.throws(() => updateUser(db, admin.id, { role_id: cashierRole }), /au moins un/);
  assert.throws(() => updateUser(db, admin.id, { active: 0 }), /désactiver votre propre compte/);

  // Le supprimer est aussi refusé (c'est le compte courant).
  assert.throws(() => removeUser(db, admin.id), /supprimer votre propre compte/);
  db.close();
});

test("création et modification d'un rôle personnalisé", () => {
  const db = createDb();
  setupAdminAccount(db);

  const role = createRole(db, {
    name: "Contrôleur",
    description: "Consultation seule",
    permissions: ["stock.view", "dashboard.view"],
  });
  assert.equal(role.is_system, 0);
  assert.deepEqual([...role.permissions].sort(), ["dashboard.view", "stock.view"]);

  const updated = updateRole(db, role.id, {
    name: "Contrôleur",
    description: "Consultation et inventaire",
    permissions: ["stock.view", "inventory.view", "dashboard.view"],
  });
  assert.equal(updated.permissions.length, 3);

  removeRole(db, role.id);
  assert.equal(
    listRoles(db).some((item) => item.id === role.id),
    false,
  );
  db.close();
});

test("les rôles système sont protégés", () => {
  const db = createDb();
  setupAdminAccount(db);

  const adminRole = listRoles(db).find((role) => role.name === "Administrateur");
  assert.equal(adminRole.is_system, 1);
  assert.throws(() => removeRole(db, adminRole.id), /rôle système/);

  // Même en tentant de réduire ses permissions, le rôle garde tout.
  const updated = updateRole(db, adminRole.id, {
    name: "Administrateur",
    permissions: ["dashboard.view"],
  });
  assert.deepEqual([...updated.permissions].sort(), [...adminRole.permissions].sort());

  // Un rôle attribué ne peut pas être supprimé.
  const custom = createRole(db, {
    name: "Équipe caisse",
    permissions: ["cash.view"],
  });
  createUser(db, {
    username: "caisse",
    full_name: "Caissière",
    role_id: custom.id,
    password: "secret123",
  });
  assert.throws(() => removeRole(db, custom.id), /encore attribué/);
  db.close();
});

test("gérer implique consulter", () => {
  const db = createDb();
  setupAdminAccount(db);

  const role = createRole(db, {
    name: "Gérant stock",
    permissions: ["stock.manage"],
  });
  createUser(db, {
    username: "magasin",
    full_name: "Magasinier",
    role_id: role.id,
    password: "secret123",
  });

  logout();
  login(db, { username: "magasin", password: "secret123" });
  assert.equal(requirePermission("stock.view").username, "magasin");
  assert.equal(requirePermission("stock.manage").username, "magasin");
  assert.throws(() => requirePermission("cash.manage"), /Accès refusé/);
  db.close();
});

test("les rôles par défaut couvrent les profils métier", () => {
  const db = createDb();
  setupAdminAccount(db);

  const roles = new Map(listRoles(db).map((role) => [role.name, new Set(role.permissions)]));
  const admin = roles.get("Administrateur");
  assert.ok(admin?.has("users.manage"));
  assert.ok(admin?.has("roles.manage"));
  assert.ok(admin?.has("backups.manage"));

  const manager = roles.get("Gestionnaire");
  assert.ok(manager?.has("sales.manage"));
  assert.ok(manager?.has("stock.manage"));
  assert.ok(manager?.has("expenses.manage"));
  assert.equal(manager?.has("users.manage"), false);
  assert.equal(manager?.has("roles.manage"), false);
  assert.equal(manager?.has("backups.manage"), false);

  const cashier = roles.get("Caissier");
  assert.ok(cashier?.has("sales.manage"));
  assert.ok(cashier?.has("cash.manage"));
  assert.ok(cashier?.has("expenses.manage"));
  assert.equal(cashier?.has("stock.manage"), false);
  assert.equal(cashier?.has("purchases.manage"), false);

  const storekeeper = roles.get("Magasinier");
  assert.ok(storekeeper?.has("stock.manage"));
  assert.ok(storekeeper?.has("inventory.manage"));
  assert.ok(storekeeper?.has("purchases.manage"));
  assert.equal(storekeeper?.has("sales.manage"), false);
  assert.equal(storekeeper?.has("cash.manage"), false);
  db.close();
});

test("le rôle Administrateur récupère les permissions ajoutées par une mise à jour", () => {
  const db = createDb();
  setupAdminAccount(db);
  const admin = listRoles(db).find((role) => role.name === "Administrateur");
  assert.ok(admin);

  db.prepare("UPDATE roles SET permissions = ? WHERE id = ?").run(
    JSON.stringify(["dashboard.view"]),
    admin.id,
  );
  ensureAuthSeed(db);

  const updated = listRoles(db).find((role) => role.name === "Administrateur");
  assert.ok(updated?.permissions.includes("dashboard.view"));
  assert.ok(updated?.permissions.includes("expenses.manage"));
  assert.ok((updated?.permissions.length ?? 0) > 1);
  db.close();
});

test("identifiants et mots de passe invalides sont refusés", () => {
  const db = createDb();
  setupAdminAccount(db);
  const cashierRole = roleId(db, "Caissier");

  assert.throws(
    () =>
      createUser(db, {
        username: "a",
        full_name: "Trop court",
        role_id: cashierRole,
        password: "secret123",
      }),
    /3 à 32 caractères/,
  );
  assert.throws(
    () =>
      createUser(db, {
        username: "valide",
        full_name: "Mot de passe court",
        role_id: cashierRole,
        password: "court",
      }),
    /au moins 6 caractères/,
  );
  assert.throws(
    () =>
      createUser(db, {
        username: "admin",
        full_name: "Doublon",
        role_id: cashierRole,
        password: "secret123",
      }),
    /déjà utilisé/,
  );
  db.close();
});
