import { useCallback, useEffect, useState } from "react";
import { Download, FolderOpen, RefreshCw, RotateCcw } from "lucide-react";
import type { BackupEntry } from "@shared/types";
import { api } from "../api";
import { useAuth } from "../auth";
import { errorMessage } from "../errors";
import { Modal } from "./Modal";

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 o";
  const units = ["o", "Ko", "Mo", "Go"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = value >= 10 || unit === 0 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("fr-FR");
}

export default function BackupPage() {
  const { can } = useAuth();
  const canManage = can("backups.manage");
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingRestore, setPendingRestore] = useState<BackupEntry | null>(null);

  const load = useCallback(async () => {
    setBackups(await api.backup.list());
  }, []);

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
  }, [load]);

  async function refresh() {
    setLoading(true);
    setError(null);
    try {
      await load();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setLoading(false);
    }
  }

  async function createBackup() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const entry = await api.backup.create();
      setNotice(`Sauvegarde créée : ${entry.name}`);
      await load();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function openFolder() {
    setError(null);
    try {
      await api.backup.openFolder();
    } catch (reason) {
      setError(errorMessage(reason));
    }
  }

  async function confirmRestore() {
    if (!pendingRestore) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api.backup.restore(pendingRestore.name);
      setPendingRestore(null);
      setNotice(
        `Base restaurée depuis ${result.restored}. Sauvegarde de sécurité : ${result.safety_backup}.`,
      );
      await load();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stock-page">
      <div className="page-header">
        <div className="page-heading">
          <h1>Sauvegardes</h1>
          <p>Créer, consulter et restaurer les sauvegardes locales de la base</p>
        </div>
        <div className="page-spacer" />
        {canManage && (
          <button
            type="button"
            className="secondary"
            onClick={() => void openFolder()}
            disabled={busy}
          >
            <FolderOpen size={14} /> Ouvrir le dossier
          </button>
        )}
        <button
          type="button"
          className="secondary"
          onClick={() => void refresh()}
          disabled={busy || loading}
        >
          <RefreshCw size={14} /> Actualiser
        </button>
        {canManage && (
          <button
            type="button"
            className="primary"
            onClick={() => void createBackup()}
            disabled={busy}
          >
            <Download size={14} /> Sauvegarder
          </button>
        )}
      </div>

      {error && <div className="error-banner">{error}</div>}
      {notice && <div className="info-banner">{notice}</div>}
      <div className="info-banner">
        La restauration remplace la base actuelle. Une sauvegarde de sécurité automatique est créée
        avant toute restauration.
      </div>

      <div className="summary-strip">
        <div className="summary-item tone-info">
          <span className="summary-label">Sauvegardes</span>
          <span className="summary-value">{backups.length}</span>
          <span className="summary-detail">Fichiers disponibles localement</span>
        </div>
        <div className="summary-item">
          <span className="summary-label">Taille totale</span>
          <span className="summary-value">
            {formatBytes(backups.reduce((sum, entry) => sum + entry.size, 0))}
          </span>
          <span className="summary-detail">Espace occupé sur le disque</span>
        </div>
        <div className="summary-item tone-success">
          <span className="summary-label">Dernière</span>
          <span className="summary-value">
            {backups.length > 0 ? formatDate(backups[0].created_at) : "—"}
          </span>
          <span className="summary-detail">Sauvegarde la plus récente</span>
        </div>
        <div className="summary-item tone-warn">
          <span className="summary-label">Restauration</span>
          <span className="summary-value">Sécurisée</span>
          <span className="summary-detail">Copie de sécurité avant remplacement</span>
        </div>
      </div>

      <div className="card">
        <div className="table-scroll">
          <table className="stock-table">
            <thead>
              <tr>
                <th>Fichier</th>
                <th>Date</th>
                <th className="num">Taille</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {backups.map((entry) => (
                <tr key={entry.name}>
                  <td title={entry.name}>{entry.name}</td>
                  <td>{formatDate(entry.created_at)}</td>
                  <td className="num">{formatBytes(entry.size)}</td>
                  <td>
                    {canManage && (
                      <button
                        type="button"
                        className="secondary"
                        disabled={busy}
                        onClick={() => setPendingRestore(entry)}
                      >
                        <RotateCcw size={14} /> Restaurer
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {!loading && backups.length === 0 && (
                <tr>
                  <td className="empty" colSpan={4}>
                    Aucune sauvegarde disponible.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {pendingRestore && (
        <Modal title="Restaurer la sauvegarde" onClose={() => !busy && setPendingRestore(null)}>
          <div className="modal-content backup-confirm">
            <p>
              Restaurer <strong>{pendingRestore.name}</strong> remplacera la base actuelle.
            </p>
            <p>
              Une sauvegarde de sécurité sera créée automatiquement avant la restauration. Après
              restauration, rechargez les données affichées si nécessaire.
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="secondary"
                onClick={() => setPendingRestore(null)}
                disabled={busy}
              >
                Annuler
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => void confirmRestore()}
                disabled={busy}
              >
                {busy ? "Restauration..." : "Restaurer"}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
