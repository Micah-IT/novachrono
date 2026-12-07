import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Lock, Pencil, Plus, Trash2, Users } from "lucide-react";
import type { Role } from "@shared/types";
import { PERMISSION_GROUPS, normalizePermissions, type Permission } from "@shared/permissions";
import { api } from "../api";
import { useAuth } from "../auth";
import { errorMessage } from "../errors";
import { Modal } from "./Modal";

interface RoleDraft {
  name: string;
  description: string;
  permissions: Permission[];
}

const EMPTY: RoleDraft = { name: "", description: "", permissions: [] };

export default function RolesPage() {
  const { can } = useAuth();
  const canManage = can("roles.manage");
  const [roles, setRoles] = useState<Role[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<Role | null | undefined>(undefined);
  const [draft, setDraft] = useState<RoleDraft>(EMPTY);

  async function load(): Promise<void> {
    setRoles(await api.roles.list());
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

  const sorted = useMemo(
    () =>
      [...roles].sort(
        (a, b) => Number(b.is_system) - Number(a.is_system) || a.name.localeCompare(b.name, "fr"),
      ),
    [roles],
  );

  const isAdminRole = editing?.is_system === 1 && editing.name === "Administrateur";
  const selected = new Set(draft.permissions);

  function openCreate(): void {
    if (!canManage) return;
    setDraft({ ...EMPTY });
    setEditing(null);
    setError("");
  }

  function openEdit(role: Role): void {
    if (!canManage) return;
    setDraft({
      name: role.name,
      description: role.description ?? "",
      permissions: [...role.permissions],
    });
    setEditing(role);
    setError("");
  }

  function toggle(permission: Permission): void {
    if (isAdminRole) return;
    setDraft((current) => {
      const next = new Set(current.permissions);
      if (next.has(permission)) {
        next.delete(permission);
        // Retirer « gérer » retire aussi « consulter ».
        if (permission.endsWith(".manage")) {
          next.delete(`${permission.slice(0, -".manage".length)}.view` as Permission);
        }
      } else {
        next.add(permission);
        // Cocher « gérer » coche aussi « consulter ».
        if (permission.endsWith(".manage")) {
          const view = `${permission.slice(0, -".manage".length)}.view` as Permission;
          next.add(view);
        }
      }
      return { ...current, permissions: normalizePermissions([...next]) };
    });
  }

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!canManage) return;
    setBusy(true);
    setError("");
    try {
      const payload = {
        name: draft.name.trim(),
        description: draft.description.trim() || null,
        permissions: draft.permissions,
      };
      if (editing) await api.roles.update(editing.id, payload);
      else await api.roles.create(payload);
      setEditing(undefined);
      await load();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function remove(role: Role): Promise<void> {
    if (!canManage || role.is_system) return;
    if (!window.confirm(`Supprimer le rôle « ${role.name} » ?`)) return;
    setBusy(true);
    setError("");
    try {
      await api.roles.remove(role.id);
      await load();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="crud-page">
      <div className="page-header">
        <div className="page-heading">
          <h1>
            Rôles & permissions
            <span className="count-pill">{roles.length}</span>
          </h1>
          <p>Définissez ce que chaque profil peut consulter et gérer</p>
        </div>
        <div className="page-spacer" />
        {canManage && (
          <button type="button" className="primary with-icon" onClick={openCreate}>
            <Plus size={16} /> Nouveau rôle
          </button>
        )}
      </div>

      {error && <div className="error-banner">{error}</div>}

      <div className="card">
        <div className="table-scroll">
          <table className="stock-table">
            <thead>
              <tr>
                <th>Rôle</th>
                <th>Description</th>
                <th className="num">Utilisateurs</th>
                <th className="num">Permissions</th>
                <th>Type</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((role) => (
                <tr key={role.id}>
                  <td>
                    <span className="cell-strong">{role.name}</span>
                  </td>
                  <td title={role.description ?? ""}>{role.description || "—"}</td>
                  <td className="num">{role.user_count}</td>
                  <td className="num">{role.permissions.length}</td>
                  <td>
                    <span className={`stock-badge ${role.is_system ? "info" : "neutral"}`}>
                      {role.is_system ? (
                        <>
                          <Lock size={12} /> Système
                        </>
                      ) : (
                        "Personnalisé"
                      )}
                    </span>
                  </td>
                  <td className="actions">
                    {canManage && (
                      <div className="row-actions">
                        <button
                          type="button"
                          className="icon-action"
                          title="Modifier"
                          aria-label="Modifier"
                          onClick={() => openEdit(role)}
                        >
                          <Pencil size={16} />
                        </button>
                        <button
                          type="button"
                          className="icon-action danger"
                          title={role.is_system ? "Rôle système protégé" : "Supprimer"}
                          aria-label="Supprimer"
                          disabled={busy || role.is_system === 1}
                          onClick={() => void remove(role)}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {!loading && sorted.length === 0 && (
                <tr>
                  <td className="empty" colSpan={6}>
                    Aucun rôle.
                  </td>
                </tr>
              )}
              {loading && sorted.length === 0 && (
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
          title={editing ? `Modifier le rôle ${editing.name}` : "Nouveau rôle"}
          onClose={() => setEditing(undefined)}
          wide
        >
          <form className="form" onSubmit={(event) => void save(event)}>
            <div className="form-fields">
              <div className="form-grid-2">
                <label>
                  <span>Nom du rôle *</span>
                  <input
                    value={draft.name}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, name: event.target.value }))
                    }
                    placeholder="Ex. Caissier"
                    disabled={isAdminRole}
                    required
                  />
                </label>
                <label>
                  <span>Description</span>
                  <input
                    value={draft.description}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, description: event.target.value }))
                    }
                    placeholder="Résumé du profil"
                  />
                </label>
              </div>

              {isAdminRole ? (
                <div className="info-banner permission-note">
                  <Lock size={14} /> Le rôle Administrateur conserve toutes les permissions : il
                  garantit qu'un compte peut toujours gérer l'application.
                </div>
              ) : (
                <div className="permission-groups">
                  {PERMISSION_GROUPS.map((group) => (
                    <section className="permission-group" key={group.key}>
                      <header>
                        <strong>{group.label}</strong>
                        <span>
                          {group.options.filter((option) => selected.has(option.key)).length}/
                          {group.options.length}
                        </span>
                      </header>
                      <div className="permission-options">
                        {group.options.map((option) => {
                          const manageKey = option.key.endsWith(".view")
                            ? (`${option.key.slice(0, -".view".length)}.manage` as Permission)
                            : null;
                          const impliedByManage = Boolean(manageKey && selected.has(manageKey));
                          const checked = selected.has(option.key) || impliedByManage;
                          return (
                            <label className="permission-check" key={option.key}>
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={impliedByManage}
                                title={
                                  impliedByManage ? "Inclus par la permission Gérer" : undefined
                                }
                                onChange={() => toggle(option.key)}
                              />
                              <span>{option.label}</span>
                            </label>
                          );
                        })}
                      </div>
                    </section>
                  ))}
                </div>
              )}

              <div className="form-hint">
                « Gérer » inclut automatiquement « Consulter ». Le nombre de permissions est
                recalculé à l'enregistrement.
              </div>
            </div>
            <footer className="form-actions">
              <button type="button" className="secondary" onClick={() => setEditing(undefined)}>
                Annuler
              </button>
              <button type="submit" className="primary" disabled={busy}>
                <Users size={15} /> Enregistrer
              </button>
            </footer>
          </form>
        </Modal>
      )}
    </div>
  );
}
