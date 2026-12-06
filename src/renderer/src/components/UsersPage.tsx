import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Pencil, Plus, ShieldCheck, Trash2 } from "lucide-react";
import type { Role, User } from "@shared/types";
import { api } from "../api";
import { useAuth } from "../auth";
import { errorMessage } from "../errors";
import { Modal } from "./Modal";

interface UserDraft {
  username: string;
  full_name: string;
  role_id: string;
  active: boolean;
  password: string;
}

const EMPTY: UserDraft = {
  username: "",
  full_name: "",
  role_id: "",
  active: true,
  password: "",
};

function formatDate(value: string | null): string {
  if (!value) return "—";
  const date = new Date(`${value.replace(" ", "T")}Z`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("fr-FR");
}

export default function UsersPage() {
  const { user: currentUser, can, refresh } = useAuth();
  const canManage = can("users.manage");
  const [users, setUsers] = useState<User[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<User | null | undefined>(undefined);
  const [draft, setDraft] = useState<UserDraft>(EMPTY);

  async function load(): Promise<void> {
    const [userRows, roleRows] = await Promise.all([api.users.list(), api.roles.list()]);
    setUsers(userRows);
    setRoles(roleRows);
  }

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void load()
      .catch((reason: unknown) => {
        if (!cancelled) setError(errorMessage(reason));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return users;
    return users.filter((row) =>
      [row.username, row.full_name, row.role_name, row.active ? "actif" : "inactif"]
        .join(" ")
        .toLowerCase()
        .includes(query),
    );
  }, [users, search]);

  function openCreate(): void {
    if (!canManage) return;
    setDraft({ ...EMPTY, role_id: roles[0] ? String(roles[0].id) : "" });
    setEditing(null);
    setError("");
  }

  function openEdit(row: User): void {
    if (!canManage) return;
    setDraft({
      username: row.username,
      full_name: row.full_name,
      role_id: String(row.role_id),
      active: row.active === 1,
      password: "",
    });
    setEditing(row);
    setError("");
  }

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!canManage) return;
    const editingSelf = Boolean(editing && editing.id === currentUser?.id);
    setBusy(true);
    setError("");
    try {
      if (!draft.role_id) throw new Error("Sélectionnez un rôle.");
      if (editing) {
        await api.users.update(editing.id, {
          username: draft.username.trim(),
          full_name: draft.full_name.trim(),
          role_id: Number(draft.role_id),
          active: draft.active ? 1 : 0,
          password: draft.password.trim() ? draft.password : null,
        });
      } else {
        await api.users.create({
          username: draft.username.trim(),
          full_name: draft.full_name.trim(),
          role_id: Number(draft.role_id),
          active: draft.active ? 1 : 0,
          password: draft.password,
        });
      }
      setEditing(undefined);
      await load();
      // Le rôle ou le nom du compte courant peut avoir changé : on rafraîchit la session.
      if (editingSelf) await refresh();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function remove(row: User): Promise<void> {
    if (!canManage) return;
    if (!window.confirm(`Supprimer l'utilisateur « ${row.username} » ?`)) return;
    setBusy(true);
    setError("");
    try {
      await api.users.remove(row.id);
      await load();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  const isSelf = editing !== null && editing !== undefined && editing.id === currentUser?.id;

  return (
    <div className="crud-page">
      <div className="page-header">
        <div className="page-heading">
          <h1>
            Utilisateurs
            <span className="count-pill">{users.length}</span>
          </h1>
          <p>Comptes, rôles et accès à l'application</p>
        </div>
        <div className="page-spacer" />
        <input
          className="search"
          type="search"
          value={search}
          placeholder="Rechercher un utilisateur..."
          onChange={(event) => setSearch(event.target.value)}
        />
        {canManage && (
          <button type="button" className="primary with-icon" onClick={openCreate}>
            <Plus size={16} /> Nouvel utilisateur
          </button>
        )}
      </div>

      {error && <div className="error-banner">{error}</div>}

      <div className="card">
        <div className="table-scroll">
          <table className="stock-table">
            <thead>
              <tr>
                <th>Identifiant</th>
                <th>Nom complet</th>
                <th>Rôle</th>
                <th>Statut</th>
                <th>Dernière connexion</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => (
                <tr key={row.id} className={row.active ? undefined : "row-out"}>
                  <td>
                    <span className="cell-strong">{row.username}</span>
                    {row.id === currentUser?.id && <span className="catalogue-tag"> vous</span>}
                  </td>
                  <td>{row.full_name}</td>
                  <td>
                    <span className="stock-badge info">
                      <ShieldCheck size={12} /> {row.role_name}
                    </span>
                  </td>
                  <td>
                    <span className={`stock-badge ${row.active ? "ok" : "out"}`}>
                      {row.active ? "Actif" : "Inactif"}
                    </span>
                  </td>
                  <td>{formatDate(row.last_login_at)}</td>
                  <td className="actions">
                    {canManage && (
                      <div className="row-actions">
                        <button
                          type="button"
                          className="icon-action"
                          title="Modifier"
                          aria-label="Modifier"
                          onClick={() => openEdit(row)}
                        >
                          <Pencil size={16} />
                        </button>
                        <button
                          type="button"
                          className="icon-action danger"
                          title={row.id === currentUser?.id ? "Compte courant" : "Supprimer"}
                          aria-label="Supprimer"
                          disabled={busy || row.id === currentUser?.id}
                          onClick={() => void remove(row)}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {!loading && filtered.length === 0 && (
                <tr>
                  <td className="empty" colSpan={6}>
                    Aucun utilisateur.
                  </td>
                </tr>
              )}
              {loading && filtered.length === 0 && (
                <tr>
                  <td className="empty" colSpan={6}>
                    Chargement…
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {editing !== undefined && (
        <Modal
          title={editing ? `Modifier ${editing.username}` : "Nouvel utilisateur"}
          onClose={() => setEditing(undefined)}
        >
          <form className="form" onSubmit={(event) => void save(event)}>
            <div className="form-fields">
              <div className="form-grid-2">
                <label>
                  <span>Identifiant *</span>
                  <input
                    value={draft.username}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, username: event.target.value }))
                    }
                    placeholder="Ex. caissier1"
                    autoComplete="off"
                    required
                  />
                </label>
                <label>
                  <span>Nom complet *</span>
                  <input
                    value={draft.full_name}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, full_name: event.target.value }))
                    }
                    placeholder="Ex. Rakoto Marie"
                    required
                  />
                </label>
                <label>
                  <span>Rôle *</span>
                  <select
                    value={draft.role_id}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, role_id: event.target.value }))
                    }
                    required
                  >
                    <option value="">—</option>
                    {roles.map((role) => (
                      <option key={role.id} value={role.id}>
                        {role.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>{editing ? "Nouveau mot de passe" : "Mot de passe *"}</span>
                  <input
                    type="password"
                    value={draft.password}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, password: event.target.value }))
                    }
                    placeholder={editing ? "Laisser vide pour conserver" : "6 caractères minimum"}
                    autoComplete="new-password"
                    minLength={editing ? undefined : 6}
                    required={!editing}
                  />
                </label>
              </div>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={draft.active}
                  disabled={isSelf}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, active: event.target.checked }))
                  }
                />
                <span>Compte actif{isSelf ? " (vous ne pouvez pas vous désactiver)" : ""}</span>
              </label>
              <div className="form-hint">
                Le mot de passe est enregistré de façon sécurisée (scrypt + sel aléatoire).
              </div>
            </div>
            <footer className="form-actions">
              <button type="button" className="secondary" onClick={() => setEditing(undefined)}>
                Annuler
              </button>
              <button type="submit" className="primary" disabled={busy}>
                Enregistrer
              </button>
            </footer>
          </form>
        </Modal>
      )}
    </div>
  );
}
