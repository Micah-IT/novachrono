import { useEffect, useMemo, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import type { Resource } from "@shared/types";
import { Modal } from "./Modal";

export interface Option {
  value: string;
  label: string;
  meta?: Record<string, string | number>;
}

export interface Field<T> {
  key: Extract<keyof T, string>;
  label: string;
  kind?: "text" | "number" | "select" | "textarea";
  required?: boolean;
  readonly?: boolean;
  options?: () => Promise<Option[]>;
  default?: string | number;
  emptyLabel?: string;
  dependsOn?: Extract<keyof T, string>;
  excludeSelf?: boolean;
}

interface CrudPageProps<T extends { id: number }, C> {
  title: string;
  subtitle: string;
  resource: Resource<T, C>;
  fields: Field<T>[];
}

export function CrudPage<T extends { id: number }, C>({
  title,
  subtitle,
  resource,
  fields,
}: CrudPageProps<T, C>) {
  const [rows, setRows] = useState<T[]>([]);
  const [options, setOptions] = useState<Record<string, Option[]>>({});
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<T | null | undefined>(undefined);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function load(): Promise<void> {
    const loaders = fields.filter((field) => field.options);
    const [data, pairs] = await Promise.all([
      resource.list(),
      Promise.all(
        loaders.map(async (field) => {
          const values = await field.options?.();
          return [field.key, values ?? []] as const;
        }),
      ),
    ]);
    setRows(data);
    setOptions(Object.fromEntries(pairs));
  }

  useEffect(() => {
    void load().catch((reason: unknown) => setError(String(reason)));
  }, []);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter((row) =>
      [String(row.id), ...fields.map((field) => display(field, row))].some((text) =>
        text.toLowerCase().includes(query),
      ),
    );
  }, [rows, search, fields, options]);

  function open(row?: T): void {
    const next: Record<string, string> = {};
    for (const field of fields) {
      if (field.readonly) continue;
      const value = row ? row[field.key] : field.default;
      next[field.key] = value === null || value === undefined ? "" : String(value);
    }
    setDraft(next);
    setEditing(row ?? null);
    setError("");
  }

  function close(): void {
    setEditing(undefined);
    setError("");
  }

  async function save(): Promise<void> {
    setBusy(true);
    setError("");
    try {
      const payload: Record<string, unknown> = {};
      for (const field of fields) {
        if (field.readonly) continue;
        const raw = (draft[field.key] ?? "").trim();
        if (field.required && !raw) {
          throw new Error(`Champ requis : ${field.label}`);
        }
        let value: unknown = raw || null;
        if (field.kind === "number") {
          value = raw ? Number(raw.replace(",", ".")) : null;
          if (value !== null && Number.isNaN(value)) {
            throw new Error(`Nombre invalide : ${field.label}`);
          }
        } else if (field.kind === "select") {
          value = raw ? Number(raw) : null;
        }
        payload[field.key] = value;
      }

      if (editing) {
        await resource.update(editing.id, payload as unknown as Partial<C>);
      } else {
        await resource.create(payload as unknown as C);
      }
      close();
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  async function remove(row: T): Promise<void> {
    if (!window.confirm("Supprimer cet enregistrement ?")) return;
    setBusy(true);
    setError("");
    try {
      await resource.remove(row.id);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  function getVisibleOptions(field: Field<T>): Option[] {
    const all = options[field.key] ?? [];
    return all.filter((option) => {
      if (field.excludeSelf && editing && option.value === String(editing.id)) return false;
      if (!field.dependsOn) return true;
      const depValue = draft[field.dependsOn];
      if (!depValue) return false;
      return String(option.meta?.[field.dependsOn] ?? "") === depValue;
    });
  }

  function display(field: Field<T>, row: T): string {
    const value = row[field.key];
    if (field.options) {
      const match = options[field.key]?.find((item) => item.value === String(value));
      return match?.label ?? "—";
    }
    if (value === null || value === undefined || value === "") return "—";
    return String(value);
  }

  function renderInput(field: Field<T>) {
    const value = draft[field.key] ?? "";
    const dependents = fields.filter((f) => f.dependsOn === field.key);
    const onChange = (next: string) =>
      setDraft((current) => {
        const updated = { ...current, [field.key]: next };
        for (const dep of dependents) {
          updated[dep.key] = "";
        }
        return updated;
      });

    if (field.options) {
      const visible = getVisibleOptions(field);
      const disabled = Boolean(field.dependsOn && !draft[field.dependsOn]);
      return (
        <select value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled}>
          <option value="">{field.emptyLabel ?? "—"}</option>
          {visible.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      );
    }

    if (field.kind === "textarea") {
      return <textarea value={value} rows={3} onChange={(event) => onChange(event.target.value)} />;
    }

    return (
      <input
        type={field.kind === "number" ? "number" : "text"}
        step={field.kind === "number" ? "any" : undefined}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    );
  }

  return (
    <div className="crud-page">
      <div className="page-header">
        <div className="page-heading">
          <h1>{title}</h1>
          <p>{subtitle}</p>
        </div>
        <div className="page-spacer" />
        <input
          className="search"
          type="search"
          value={search}
          placeholder="Rechercher dans les colonnes..."
          onChange={(event) => setSearch(event.target.value)}
        />
        <button type="button" className="primary with-icon" onClick={() => open()}>
          <Plus size={16} />
          Nouveau
        </button>
      </div>

      {error && <div className="error-banner">{error}</div>}

      <div className="card">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>ID</th>
                {fields.map((field) => (
                  <th key={field.key}>{field.label}</th>
                ))}
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => (
                <tr key={row.id}>
                  <td>{row.id}</td>
                  {fields.map((field) => (
                    <td key={field.key} title={display(field, row)}>
                      {display(field, row)}
                    </td>
                  ))}
                  <td className="actions">
                    <button
                      type="button"
                      className="icon-action"
                      title="Modifier"
                      aria-label="Modifier"
                      onClick={() => open(row)}
                    >
                      <Pencil size={16} />
                    </button>
                    <button
                      type="button"
                      className="icon-action danger"
                      title="Supprimer"
                      aria-label="Supprimer"
                      disabled={busy}
                      onClick={() => void remove(row)}
                    >
                      <Trash2 size={16} />
                    </button>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td className="empty" colSpan={fields.length + 2}>
                    Aucune donnée
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {editing !== undefined && (
        <Modal title={`${editing ? "Modifier" : "Nouveau"} ${title}`} onClose={close}>
          <form
            className="form"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <div className="form-fields">
              {fields.map(
                (field) =>
                  !field.readonly && (
                    <label key={field.key}>
                      <span>
                        {field.label}
                        {field.required && " *"}
                      </span>
                      {renderInput(field)}
                    </label>
                  ),
              )}
            </div>
            <footer className="form-actions">
              <button type="button" className="secondary" onClick={close}>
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
