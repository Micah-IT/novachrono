import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import type { Resource } from "@shared/types";
import { errorMessage } from "../errors";
import { Modal } from "./Modal";

export interface Option {
  value: string;
  label: string;
  meta?: Record<string, string | number>;
}

export interface Field<T> {
  key: Extract<keyof T, string>;
  label: string;
  kind?: "text" | "number" | "date" | "select" | "textarea" | "checkbox";
  required?: boolean;
  readonly?: boolean;
  options?: () => Promise<Option[]>;
  parse?: (raw: string) => unknown;
  format?: (value: unknown) => string;
  default?: string | number;
  emptyLabel?: string;
  dependsOn?: Extract<keyof T, string>;
  excludeSelf?: boolean;
  excludeSameAs?: Extract<keyof T, string>;
  excludeDescendants?: Extract<keyof T, string>;
}

type SortKey<T> = Extract<keyof T, string>;
type SortDirection = "asc" | "desc";

interface SortState<T> {
  key: SortKey<T>;
  direction: SortDirection;
}

const PAGE_SIZES = [10, 25, 50] as const;

function isEmpty(value: unknown): boolean {
  return value === null || value === undefined || value === "";
}

function compareValues(a: unknown, b: unknown): number {
  const emptyA = isEmpty(a);
  const emptyB = isEmpty(b);
  if (emptyA || emptyB) {
    if (emptyA && emptyB) return 0;
    return emptyA ? 1 : -1; // Les valeurs vides restent toujours en fin.
  }
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), "fr", { numeric: true, sensitivity: "base" });
}

interface CrudPageProps<T extends { id: number }, C> {
  title: string;
  subtitle: string;
  resource: Resource<T, C>;
  fields: Field<T>[];
  /** Masque les boutons de création, modification et suppression. */
  canManage?: boolean;
  renderRowActions?: (row: T) => ReactNode;
}

export function CrudPage<T extends { id: number }, C>({
  title,
  subtitle,
  resource,
  fields,
  canManage = true,
  renderRowActions,
}: CrudPageProps<T, C>) {
  const [rows, setRows] = useState<T[]>([]);
  const [options, setOptions] = useState<Record<string, Option[]>>({});
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortState<T> | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(PAGE_SIZES[0]);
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
    let cancelled = false;
    void load().catch((reason: unknown) => {
      if (!cancelled) setError(errorMessage(reason));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setPage(1);
  }, [search, sort, pageSize, rows.length]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter((row) => {
      const values = [
        String(row.id),
        ...fields.flatMap((field) => {
          const raw = row[field.key];
          return isEmpty(raw) ? [display(field, row)] : [display(field, row), String(raw)];
        }),
      ];
      return values.some((text) => text.toLowerCase().includes(query));
    });
  }, [rows, search, fields, options]);

  const sorted = useMemo(() => {
    if (!sort) return filtered;
    const field = fields.find((item) => item.key === sort.key);
    const valueOf = (row: T): unknown => {
      if (sort.key === "id") return row.id;
      if (field?.options) return display(field, row);
      return row[sort.key];
    };
    const direction = sort.direction === "asc" ? 1 : -1;

    return [...filtered].toSorted((a, b) => {
      const valueA = valueOf(a);
      const valueB = valueOf(b);
      const comparison = compareValues(valueA, valueB);
      if (comparison === 0) return a.id - b.id;
      if (isEmpty(valueA) || isEmpty(valueB)) return comparison;
      return comparison * direction;
    });
  }, [filtered, fields, options, sort]);

  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const start = (currentPage - 1) * pageSize;
  const visibleRows = sorted.slice(start, start + pageSize);
  const tableMinWidth = Math.max(560, 152 + fields.length * 110);

  function open(row?: T): void {
    const next: Record<string, string> = {};
    for (const field of fields) {
      if (field.readonly) continue;
      const value = row ? row[field.key] : field.default;
      next[field.key] =
        field.kind === "checkbox"
          ? value === true || value === 1 || value === "1"
            ? "1"
            : ""
          : value === null || value === undefined
            ? ""
            : String(value);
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
        if (field.kind === "checkbox") {
          value = raw ? 1 : 0;
        } else if (field.parse) {
          value = raw ? field.parse(raw) : null;
        } else if (field.kind === "number") {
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
      setError(errorMessage(reason));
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
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  function toggleSort(key: SortKey<T>): void {
    setSort((current) => {
      if (!current || current.key !== key) return { key, direction: "asc" };
      if (current.direction === "asc") return { key, direction: "desc" };
      return null;
    });
  }

  function getVisibleOptions(field: Field<T>): Option[] {
    const all = options[field.key] ?? [];
    const excluded = new Set<string>();

    if (field.excludeSameAs) {
      const other = draft[field.excludeSameAs];
      if (other) excluded.add(String(other));
    }
    if (editing) {
      if (field.excludeSelf) excluded.add(String(editing.id));
      if (field.excludeDescendants) {
        const parentKey = field.excludeDescendants;
        excluded.add(String(editing.id));
        let found = true;
        while (found) {
          found = false;
          for (const row of rows) {
            const parentId = row[parentKey];
            if (
              parentId !== null &&
              parentId !== undefined &&
              excluded.has(String(parentId)) &&
              !excluded.has(String(row.id))
            ) {
              excluded.add(String(row.id));
              found = true;
            }
          }
        }
      }
    }

    return all.filter((option) => {
      if (excluded.has(option.value)) return false;
      if (!field.dependsOn) return true;
      const depValue = draft[field.dependsOn];
      if (!depValue) return false;
      return String(option.meta?.[field.dependsOn] ?? "") === depValue;
    });
  }

  function display(field: Field<T>, row: T): string {
    const value = row[field.key];
    if (field.kind === "checkbox") {
      return value ? "Oui" : "Non";
    }
    if (field.options) {
      const match = options[field.key]?.find((item) => item.value === String(value));
      return match?.label ?? "—";
    }
    if (isEmpty(value)) return "—";
    if (field.format) return field.format(value);
    return String(value);
  }

  function renderHeader(key: string, label: string, numeric = false) {
    const sortKey = key as SortKey<T>;
    const Icon =
      sort && sort.key === sortKey ? (sort.direction === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;

    return (
      <th
        key={key}
        className={numeric ? "num" : undefined}
        aria-sort={
          sort && sort.key === sortKey
            ? sort.direction === "asc"
              ? "ascending"
              : "descending"
            : "none"
        }
      >
        <button
          type="button"
          className="sort-button"
          title={`Trier par ${label}`}
          onClick={() => toggleSort(sortKey)}
        >
          <span>{label}</span>
          <Icon size={13} aria-hidden="true" />
        </button>
      </th>
    );
  }

  function renderInput(field: Field<T>) {
    const value = draft[field.key] ?? "";
    const dependents = fields.filter((f) => f.dependsOn === field.key);
    const sameAsDependents = fields.filter((f) => f.excludeSameAs === field.key);
    const onChange = (next: string) =>
      setDraft((current) => {
        const updated = { ...current, [field.key]: next };
        for (const dep of dependents) {
          updated[dep.key] = "";
        }
        for (const dep of sameAsDependents) {
          if (updated[dep.key] === next) updated[dep.key] = "";
        }
        return updated;
      });

    if (field.kind === "checkbox") {
      return (
        <input
          type="checkbox"
          checked={value === "1"}
          onChange={(event) => onChange(event.target.checked ? "1" : "")}
        />
      );
    }

    if (field.options) {
      const visible = getVisibleOptions(field);
      const disabled = Boolean(field.dependsOn && !draft[field.dependsOn]);
      return (
        <select
          value={value}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
        >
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
        type={field.kind === "number" ? "number" : field.kind === "date" ? "date" : "text"}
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
          <h1>
            {title}
            <span className="count-pill">{sorted.length}</span>
          </h1>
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
        <button
          type="button"
          className="primary with-icon"
          onClick={() => open()}
          hidden={!canManage}
        >
          <Plus size={16} />
          Nouveau
        </button>
      </div>

      {error && <div className="error-banner">{error}</div>}

      <div className="card">
        <div className="table-scroll">
          <table
            className={renderRowActions ? "has-extra-actions" : undefined}
            style={{ minWidth: tableMinWidth }}
          >
            <thead>
              <tr>
                {renderHeader("id", "ID", true)}
                {fields.map((field) =>
                  renderHeader(field.key, field.label, field.kind === "number"),
                )}
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => (
                <tr key={row.id}>
                  <td className="num">{row.id}</td>
                  {fields.map((field) => {
                    const numeric = field.kind === "number";
                    return (
                      <td
                        key={field.key}
                        className={numeric ? "num" : undefined}
                        title={display(field, row)}
                      >
                        {display(field, row)}
                      </td>
                    );
                  })}
                  <td className="actions">
                    <div className="row-actions">
                      {renderRowActions?.(row)}
                      {canManage && (
                        <>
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
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {visibleRows.length === 0 && (
                <tr>
                  <td className="empty" colSpan={fields.length + 2}>
                    Aucune donnée
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="table-footer">
          <span className="pagination-info">
            {sorted.length === 0
              ? "Aucun résultat"
              : `${start + 1}–${Math.min(start + pageSize, sorted.length)} sur ${sorted.length}`}
          </span>
          <label className="page-size">
            Lignes par page
            <select value={pageSize} onChange={(event) => setPageSize(Number(event.target.value))}>
              {PAGE_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </label>
          <div className="pagination-controls">
            <button
              type="button"
              className="page-button"
              aria-label="Page précédente"
              disabled={currentPage <= 1}
              onClick={() => setPage(currentPage - 1)}
            >
              <ChevronLeft size={16} />
            </button>
            <span className="page-label" aria-live="polite">
              Page {currentPage} / {pageCount}
            </span>
            <button
              type="button"
              className="page-button"
              aria-label="Page suivante"
              disabled={currentPage >= pageCount}
              onClick={() => setPage(currentPage + 1)}
            >
              <ChevronRight size={16} />
            </button>
          </div>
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
