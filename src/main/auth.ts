import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  AuthStatus,
  AuthUser,
  ChangePasswordInput,
  CreateUserInput,
  LoginInput,
  Role,
  RoleInput,
  SetupAdminInput,
  UpdateUserInput,
  User,
} from "../shared/types";
import {
  ADMIN_ROLE_NAME,
  ALL_PERMISSIONS,
  DEFAULT_ROLES,
  grantsPermission,
  normalizePermissions,
  parsePermissions,
  permissionLabel,
  type Permission,
} from "../shared/permissions.ts";
import { writeAudit } from "./audit.ts";
import { domainError } from "./errors.ts";

/**
 * Authentification locale, rôles et permissions.
 *
 * Les mots de passe sont dérivés avec scrypt et un sel aléatoire par compte.
 * La session courante vit en mémoire du processus principal : l'application
 * étant une fenêtre unique, aucun jeton ne circule côté renderer.
 */

const SCRYPT_KEY_LENGTH = 64;
const PASSWORD_MIN_LENGTH = 6;
const USERNAME_PATTERN = /^[a-zA-Z0-9._-]{3,32}$/;

/** Durée de validité d'une session mémorisée (« se souvenir de moi »). */
export const REMEMBER_SESSION_TTL_MS = 4 * 60 * 60 * 1000;

interface RoleRow {
  id: number;
  name: string;
  description: string | null;
  permissions: string;
  is_system: number;
  user_count?: number;
  created_at: string;
  updated_at: string;
}

interface UserRow {
  id: number;
  username: string;
  full_name: string;
  password_hash: string;
  password_salt: string;
  role_id: number;
  role_name: string;
  role_permissions: string;
  active: number;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

let sessionUser: AuthUser | null = null;

function tx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function normalizeText(value: string | null | undefined): string {
  return String(value ?? "").trim();
}

function normalizeUsername(value: string): string {
  return normalizeText(value);
}

function assertUsername(value: string): string {
  const username = normalizeUsername(value);
  if (!USERNAME_PATTERN.test(username)) {
    throw domainError(
      "VALIDATION",
      "L'identifiant doit contenir 3 à 32 caractères : lettres, chiffres, point, tiret ou souligné.",
    );
  }
  return username;
}

function assertPassword(value: string | null | undefined): string {
  const password = String(value ?? "");
  if (password.length < PASSWORD_MIN_LENGTH) {
    throw domainError(
      "VALIDATION",
      `Le mot de passe doit contenir au moins ${PASSWORD_MIN_LENGTH} caractères.`,
    );
  }
  return password;
}

function assertFullName(value: string | null | undefined): string {
  const fullName = normalizeText(value);
  if (!fullName) {
    throw domainError("VALIDATION", "Le nom complet est obligatoire.");
  }
  return fullName;
}

function hashPassword(password: string): { hash: string; salt: string } {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, SCRYPT_KEY_LENGTH).toString("hex");
  return { hash, salt };
}

function verifyPassword(password: string, hash: string, salt: string): boolean {
  try {
    const expected = Buffer.from(hash, "hex");
    const actual = scryptSync(password, salt, expected.length || SCRYPT_KEY_LENGTH);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

function mapRole(row: RoleRow): Role {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    permissions: parsePermissions(row.permissions),
    is_system: row.is_system ? 1 : 0,
    user_count: Number(row.user_count ?? 0),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function mapUser(row: UserRow): User {
  return {
    id: row.id,
    username: row.username,
    full_name: row.full_name,
    role_id: row.role_id,
    role_name: row.role_name,
    active: row.active ? 1 : 0,
    created_at: row.created_at,
    updated_at: row.updated_at,
    last_login_at: row.last_login_at,
  };
}

function mapAuthUser(row: UserRow): AuthUser {
  return {
    ...mapUser(row),
    permissions: parsePermissions(row.role_permissions),
  };
}

const USER_SELECT = `
  SELECT u.id, u.username, u.full_name, u.password_hash, u.password_salt, u.role_id,
         r.name AS role_name, r.permissions AS role_permissions, u.active,
         u.created_at, u.updated_at, u.last_login_at
  FROM users u
  JOIN roles r ON r.id = u.role_id
`;

function findUserRow(db: DatabaseSync, id: number): UserRow | undefined {
  return db.prepare(`${USER_SELECT} WHERE u.id = ?`).get(id) as UserRow | undefined;
}

function findUserByUsername(db: DatabaseSync, username: string): UserRow | undefined {
  return db
    .prepare(`${USER_SELECT} WHERE u.username = ? COLLATE NOCASE`)
    .get(normalizeUsername(username)) as UserRow | undefined;
}

function findRoleRow(db: DatabaseSync, id: number): RoleRow | undefined {
  return db
    .prepare(
      `SELECT r.*, (SELECT COUNT(*) FROM users u WHERE u.role_id = r.id) AS user_count
       FROM roles r WHERE r.id = ?`,
    )
    .get(id) as RoleRow | undefined;
}

function rolePermissions(db: DatabaseSync, roleId: number): Permission[] {
  const row = db.prepare("SELECT permissions FROM roles WHERE id = ?").get(roleId) as
    { permissions: string } | undefined;
  return row ? parsePermissions(row.permissions) : [];
}

function countActiveManagers(db: DatabaseSync, excludeUserId?: number): number {
  const rows = db
    .prepare(
      `SELECT u.id, u.active, r.permissions
       FROM users u JOIN roles r ON r.id = u.role_id
       WHERE u.active = 1`,
    )
    .all() as { id: number; active: number; permissions: string }[];
  return rows.filter(
    (row) =>
      row.id !== excludeUserId &&
      grantsPermission(parsePermissions(row.permissions), "users.manage"),
  ).length;
}

function assertManagerRemains(db: DatabaseSync, excludeUserId: number): void {
  if (countActiveManagers(db, excludeUserId) === 0) {
    throw domainError(
      "CONFLICT",
      "Impossible : il doit rester au moins un utilisateur actif autorisé à gérer les comptes.",
    );
  }
}

function audit(
  db: DatabaseSync,
  actor: string,
  action: string,
  entity: "user" | "role",
  entityId: number | null,
  summary: string,
  details?: unknown,
  before?: unknown,
  after?: unknown,
): void {
  writeAudit(db, {
    actor,
    action,
    entity,
    entity_id: entityId,
    summary,
    details,
    before,
    after,
  });
}

/**
 * Le rôle Administrateur doit toujours posséder toutes les permissions
 * connues, y compris celles ajoutées par une nouvelle version de l'application.
 */
function syncAdminRole(db: DatabaseSync): void {
  const row = db
    .prepare("SELECT id, permissions FROM roles WHERE name = ? AND is_system = 1")
    .get(ADMIN_ROLE_NAME) as { id: number; permissions: string } | undefined;
  if (!row) return;
  const before = parsePermissions(row.permissions);
  const merged = normalizePermissions([...before, ...ALL_PERMISSIONS]);
  if (merged.length === before.length) return;
  db.prepare("UPDATE roles SET permissions = ?, updated_at = datetime('now') WHERE id = ?").run(
    JSON.stringify(merged),
    row.id,
  );
}

/** Crée les rôles par défaut la première fois (table vide). */
export function ensureAuthSeed(db: DatabaseSync): void {
  const count = db.prepare("SELECT COUNT(*) AS n FROM roles").get() as { n: number };
  if (Number(count.n) === 0) {
    const insert = db.prepare(
      "INSERT INTO roles (name, description, permissions, is_system) VALUES (?, ?, ?, 1)",
    );
    for (const role of DEFAULT_ROLES) {
      insert.run(role.name, role.description, JSON.stringify(role.permissions));
    }
  }
  syncAdminRole(db);
}

function refreshSession(db: DatabaseSync): AuthUser | null {
  if (!sessionUser) return null;
  const row = findUserRow(db, sessionUser.id);
  if (!row || !row.active) {
    sessionUser = null;
    return null;
  }
  sessionUser = mapAuthUser(row);
  return sessionUser;
}

export function currentUser(): AuthUser | null {
  return sessionUser;
}

/** Acteur lisible pour le journal d'audit. */
export function currentActor(): string {
  return sessionUser?.username ?? "local";
}

export function hasPermission(permission: Permission): boolean {
  return Boolean(sessionUser && grantsPermission(sessionUser.permissions, permission));
}

export function requireAuth(): AuthUser {
  if (!sessionUser) {
    throw domainError("AUTH", "Veuillez vous connecter pour continuer.");
  }
  return sessionUser;
}

export function requirePermission(permission: Permission): AuthUser {
  const user = requireAuth();
  if (!grantsPermission(user.permissions, permission)) {
    throw domainError(
      "FORBIDDEN",
      `Accès refusé : votre rôle ne permet pas « ${permissionLabel(permission)} ».`,
    );
  }
  return user;
}

export function getAuthStatus(db: DatabaseSync): AuthStatus {
  ensureAuthSeed(db);
  const count = db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number };
  const user = refreshSession(db);
  return { needs_setup: Number(count.n) === 0, user };
}

/** Crée le premier administrateur puis ouvre sa session. */
export function setupAdmin(db: DatabaseSync, input: SetupAdminInput): AuthUser {
  ensureAuthSeed(db);
  const count = db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number };
  if (Number(count.n) > 0) {
    throw domainError("CONFLICT", "Un administrateur existe déjà. Connectez-vous.");
  }
  const username = assertUsername(input.username);
  const fullName = assertFullName(input.full_name);
  const password = assertPassword(input.password);
  const role = db.prepare("SELECT id FROM roles WHERE name = ?").get(ADMIN_ROLE_NAME) as
    { id: number } | undefined;
  if (!role) {
    throw domainError("INTERNAL", "Le rôle Administrateur est introuvable.");
  }

  const { hash, salt } = hashPassword(password);
  const info = db
    .prepare(
      `INSERT INTO users (username, full_name, password_hash, password_salt, role_id, active)
       VALUES (?, ?, ?, ?, ?, 1)`,
    )
    .run(username, fullName, hash, salt, role.id);

  const row = findUserRow(db, Number(info.lastInsertRowid));
  if (!row) throw domainError("INTERNAL", "L'utilisateur n'a pas pu être créé.");
  sessionUser = mapAuthUser(row);
  audit(db, username, "setup", "user", row.id, `Création du compte administrateur ${username}`, {
    username,
    role: ADMIN_ROLE_NAME,
  });
  return sessionUser;
}

export function login(db: DatabaseSync, input: LoginInput): AuthUser {
  ensureAuthSeed(db);
  const row = findUserByUsername(db, input.username);
  if (
    !row ||
    !row.active ||
    !verifyPassword(String(input.password ?? ""), row.password_hash, row.password_salt)
  ) {
    throw domainError("AUTH", "Identifiant ou mot de passe incorrect.");
  }
  db.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?").run(row.id);
  const fresh = findUserRow(db, row.id);
  if (!fresh) throw domainError("INTERNAL", "Compte introuvable.");
  sessionUser = mapAuthUser(fresh);
  audit(db, fresh.username, "login", "user", fresh.id, `Connexion de ${fresh.username}`);
  return sessionUser;
}

export function logout(): void {
  sessionUser = null;
}

/** Empreinte SHA-256 d'un jeton : le jeton brut n'est jamais stocké. */
function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export interface PersistentSession {
  token: string;
  expires_at: number;
}

/**
 * Crée un jeton de session mémorisée pour un utilisateur.
 *
 * Un seul jeton est conservé par compte : le précédent est remplacé, ce qui
 * invalide les anciennes sessions mémorisées. Les jetons expirés sont purgés.
 */
export function createPersistentSession(
  db: DatabaseSync,
  userId: number,
  ttlMs: number = REMEMBER_SESSION_TTL_MS,
): PersistentSession {
  const token = randomBytes(32).toString("hex");
  const expiresAt = Date.now() + Math.max(0, ttlMs);
  db.prepare("DELETE FROM auth_sessions WHERE expires_at <= ?").run(Date.now());
  db.prepare("DELETE FROM auth_sessions WHERE user_id = ?").run(userId);
  db.prepare("INSERT INTO auth_sessions (user_id, token_hash, expires_at) VALUES (?, ?, ?)").run(
    userId,
    hashSessionToken(token),
    expiresAt,
  );
  return { token, expires_at: expiresAt };
}

/**
 * Restaure la session mémorisée correspondant au jeton, si elle est encore
 * valide et que le compte est actif. Les jetons invalides sont supprimés.
 */
export function resumePersistentSession(
  db: DatabaseSync,
  token: string | null | undefined,
): AuthUser | null {
  const raw = String(token ?? "").trim();
  if (!raw) return null;
  const row = db
    .prepare("SELECT id, user_id, expires_at FROM auth_sessions WHERE token_hash = ?")
    .get(hashSessionToken(raw)) as { id: number; user_id: number; expires_at: number } | undefined;
  if (!row) return null;
  if (Number(row.expires_at) <= Date.now()) {
    db.prepare("DELETE FROM auth_sessions WHERE id = ?").run(row.id);
    return null;
  }
  const userRow = findUserRow(db, Number(row.user_id));
  if (!userRow || !userRow.active) {
    db.prepare("DELETE FROM auth_sessions WHERE id = ?").run(row.id);
    return null;
  }
  db.prepare("UPDATE auth_sessions SET last_used_at = datetime('now') WHERE id = ?").run(row.id);
  sessionUser = mapAuthUser(userRow);
  return sessionUser;
}

/** Supprime les sessions mémorisées d'un compte (déconnexion, mot de passe...). */
export function clearPersistentSessions(db: DatabaseSync, userId: number): void {
  db.prepare("DELETE FROM auth_sessions WHERE user_id = ?").run(userId);
}

/**
 * Change le mot de passe du compte connecté.
 *
 * L'ancien mot de passe est exigé pour qu'une session laissée ouverte ne
 * suffise pas à verrouiller le compte. La session courante reste active.
 */
export function changeOwnPassword(db: DatabaseSync, input: ChangePasswordInput): void {
  tx(db, () => {
    const user = requireAuth();
    const row = findUserRow(db, user.id);
    if (!row) throw domainError("NOT_FOUND", "Compte introuvable.");
    if (
      !verifyPassword(String(input?.current_password ?? ""), row.password_hash, row.password_salt)
    ) {
      throw domainError("AUTH", "Le mot de passe actuel est incorrect.");
    }
    const password = assertPassword(input?.new_password);
    if (verifyPassword(password, row.password_hash, row.password_salt)) {
      throw domainError("VALIDATION", "Le nouveau mot de passe doit être différent de l'actuel.");
    }
    const { hash, salt } = hashPassword(password);
    db.prepare(
      `UPDATE users
       SET password_hash = ?, password_salt = ?, updated_at = datetime('now')
       WHERE id = ?`,
    ).run(hash, salt, row.id);
    clearPersistentSessions(db, row.id);
    audit(
      db,
      row.username,
      "update",
      "user",
      row.id,
      `Changement du mot de passe de ${row.username}`,
      {
        password_changed: true,
        self_service: true,
      },
    );
  });
}

export function listUsers(db: DatabaseSync): User[] {
  const rows = db
    .prepare(`${USER_SELECT} ORDER BY u.active DESC, u.full_name COLLATE NOCASE`)
    .all() as unknown as UserRow[];
  return rows.map(mapUser);
}

export function createUser(db: DatabaseSync, input: CreateUserInput): User {
  return tx(db, () => {
    const actor = requirePermission("users.manage").username;
    const username = assertUsername(input.username);
    const fullName = assertFullName(input.full_name);
    const password = assertPassword(input.password);
    if (!findRoleRow(db, input.role_id)) {
      throw domainError("VALIDATION", "Le rôle sélectionné est introuvable.");
    }
    if (findUserByUsername(db, username)) {
      throw domainError("CONFLICT", "Cet identifiant est déjà utilisé.");
    }
    const { hash, salt } = hashPassword(password);
    const info = db
      .prepare(
        `INSERT INTO users (username, full_name, password_hash, password_salt, role_id, active)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(username, fullName, hash, salt, input.role_id, input.active === 0 ? 0 : 1);
    const row = findUserRow(db, Number(info.lastInsertRowid));
    if (!row) throw domainError("INTERNAL", "L'utilisateur n'a pas pu être créé.");
    audit(db, actor, "create", "user", row.id, `Création de l'utilisateur ${username}`, {
      username,
      role_id: input.role_id,
      active: row.active,
    });
    return mapUser(row);
  });
}

export function updateUser(db: DatabaseSync, id: number, input: UpdateUserInput): User {
  return tx(db, () => {
    const actor = requirePermission("users.manage");
    const before = findUserRow(db, id);
    if (!before) throw domainError("NOT_FOUND", "Utilisateur introuvable.");

    const username =
      input.username !== undefined ? assertUsername(input.username) : before.username;
    const fullName =
      input.full_name !== undefined ? assertFullName(input.full_name) : before.full_name;
    const roleId = input.role_id !== undefined ? input.role_id : before.role_id;
    if (!findRoleRow(db, roleId)) {
      throw domainError("VALIDATION", "Le rôle sélectionné est introuvable.");
    }
    const active = input.active !== undefined ? (input.active ? 1 : 0) : before.active;

    const duplicate = findUserByUsername(db, username);
    if (duplicate && duplicate.id !== id) {
      throw domainError("CONFLICT", "Cet identifiant est déjà utilisé.");
    }
    if (actor.id === id && active === 0) {
      throw domainError("CONFLICT", "Vous ne pouvez pas désactiver votre propre compte.");
    }

    const wasManager =
      before.active === 1 &&
      grantsPermission(parsePermissions(before.role_permissions), "users.manage");
    const willBeManager =
      active === 1 && grantsPermission(rolePermissions(db, roleId), "users.manage");
    if (wasManager && !willBeManager) {
      assertManagerRemains(db, id);
    }

    const assignments = ["username = ?", "full_name = ?", "role_id = ?", "active = ?"];
    const params: (string | number)[] = [username, fullName, roleId, active];
    let passwordChanged = false;
    if (input.password !== undefined && input.password !== null && input.password !== "") {
      const password = assertPassword(input.password);
      const { hash, salt } = hashPassword(password);
      assignments.push("password_hash = ?", "password_salt = ?");
      params.push(hash, salt);
      passwordChanged = true;
    }
    assignments.push("updated_at = datetime('now')");
    db.prepare(`UPDATE users SET ${assignments.join(", ")} WHERE id = ?`).run(...params, id);
    if (passwordChanged || active === 0) clearPersistentSessions(db, id);

    const after = findUserRow(db, id);
    if (!after) throw domainError("INTERNAL", "Utilisateur introuvable après mise à jour.");
    if (sessionUser?.id === id) refreshSession(db);
    audit(
      db,
      actor.username,
      "update",
      "user",
      id,
      `Modification de l'utilisateur ${after.username}`,
      {
        username: after.username,
        role_id: after.role_id,
        active: after.active,
        password_changed: Boolean(input.password),
      },
      mapUser(before),
      mapUser(after),
    );
    return mapUser(after);
  });
}

export function removeUser(db: DatabaseSync, id: number): void {
  tx(db, () => {
    const actor = requirePermission("users.manage");
    const before = findUserRow(db, id);
    if (!before) throw domainError("NOT_FOUND", "Utilisateur introuvable.");
    if (actor.id === id) {
      throw domainError("CONFLICT", "Vous ne pouvez pas supprimer votre propre compte.");
    }
    const wasManager =
      before.active === 1 &&
      grantsPermission(parsePermissions(before.role_permissions), "users.manage");
    if (wasManager) assertManagerRemains(db, id);
    db.prepare("DELETE FROM users WHERE id = ?").run(id);
    audit(
      db,
      actor.username,
      "remove",
      "user",
      id,
      `Suppression de l'utilisateur ${before.username}`,
      undefined,
      mapUser(before),
      null,
    );
  });
}

export function listRoles(db: DatabaseSync): Role[] {
  ensureAuthSeed(db);
  const rows = db
    .prepare(
      `SELECT r.*, (SELECT COUNT(*) FROM users u WHERE u.role_id = r.id) AS user_count
       FROM roles r ORDER BY r.is_system DESC, r.name COLLATE NOCASE`,
    )
    .all() as unknown as RoleRow[];
  return rows.map(mapRole);
}

export function createRole(db: DatabaseSync, input: RoleInput): Role {
  return tx(db, () => {
    const actor = requirePermission("roles.manage");
    const name = normalizeText(input.name);
    if (!name) throw domainError("VALIDATION", "Le nom du rôle est obligatoire.");
    const existing = db.prepare("SELECT id FROM roles WHERE name = ? COLLATE NOCASE").get(name);
    if (existing) throw domainError("CONFLICT", "Un rôle porte déjà ce nom.");
    const permissions = normalizePermissions(input.permissions);
    const info = db
      .prepare(
        `INSERT INTO roles (name, description, permissions, is_system)
         VALUES (?, ?, ?, 0)`,
      )
      .run(name, normalizeText(input.description) || null, JSON.stringify(permissions));
    const row = findRoleRow(db, Number(info.lastInsertRowid));
    if (!row) throw domainError("INTERNAL", "Le rôle n'a pas pu être créé.");
    audit(db, actor.username, "create", "role", row.id, `Création du rôle ${name}`, {
      name,
      permissions,
    });
    return mapRole(row);
  });
}

export function updateRole(db: DatabaseSync, id: number, input: RoleInput): Role {
  return tx(db, () => {
    const actor = requirePermission("roles.manage");
    const beforeRow = findRoleRow(db, id);
    if (!beforeRow) throw domainError("NOT_FOUND", "Rôle introuvable.");
    const before = mapRole(beforeRow);

    const isAdmin = before.is_system === 1 && before.name === ADMIN_ROLE_NAME;
    const name = isAdmin ? ADMIN_ROLE_NAME : normalizeText(input.name);
    if (!name) throw domainError("VALIDATION", "Le nom du rôle est obligatoire.");
    const duplicate = db.prepare("SELECT id FROM roles WHERE name = ? COLLATE NOCASE").get(name) as
      { id: number } | undefined;
    if (duplicate && duplicate.id !== id) {
      throw domainError("CONFLICT", "Un rôle porte déjà ce nom.");
    }
    const permissions = isAdmin ? [...ALL_PERMISSIONS] : normalizePermissions(input.permissions);

    // Empêche de retirer la dernière permission de gestion des comptes.
    const touchesManagers =
      grantsPermission(before.permissions, "users.manage") &&
      !grantsPermission(permissions, "users.manage");
    if (touchesManagers) {
      const remaining = db
        .prepare(
          `SELECT u.id, r.permissions
           FROM users u JOIN roles r ON r.id = u.role_id
           WHERE u.active = 1 AND u.role_id <> ?`,
        )
        .all(id) as { id: number; permissions: string }[];
      if (
        !remaining.some((row) =>
          grantsPermission(parsePermissions(row.permissions), "users.manage"),
        )
      ) {
        throw domainError(
          "CONFLICT",
          "Impossible : il doit rester au moins un rôle actif autorisé à gérer les comptes.",
        );
      }
    }

    db.prepare(
      `UPDATE roles SET name = ?, description = ?, permissions = ?, updated_at = datetime('now')
       WHERE id = ?`,
    ).run(name, normalizeText(input.description) || null, JSON.stringify(permissions), id);

    if (sessionUser && sessionUser.role_id === id) refreshSession(db);
    const afterRow = findRoleRow(db, id);
    if (!afterRow) throw domainError("INTERNAL", "Rôle introuvable après mise à jour.");
    audit(
      db,
      actor.username,
      "update",
      "role",
      id,
      `Modification du rôle ${name}`,
      { name, permissions },
      before,
      mapRole(afterRow),
    );
    return mapRole(afterRow);
  });
}

export function removeRole(db: DatabaseSync, id: number): void {
  tx(db, () => {
    const actor = requirePermission("roles.manage");
    const beforeRow = findRoleRow(db, id);
    if (!beforeRow) throw domainError("NOT_FOUND", "Rôle introuvable.");
    if (beforeRow.is_system) {
      throw domainError("CONFLICT", "Un rôle système ne peut pas être supprimé.");
    }
    if (Number(beforeRow.user_count ?? 0) > 0) {
      throw domainError("CONFLICT", "Ce rôle est encore attribué à un utilisateur.");
    }
    db.prepare("DELETE FROM roles WHERE id = ?").run(id);
    audit(
      db,
      actor.username,
      "remove",
      "role",
      id,
      `Suppression du rôle ${beforeRow.name}`,
      undefined,
      mapRole(beforeRow),
      null,
    );
  });
}
