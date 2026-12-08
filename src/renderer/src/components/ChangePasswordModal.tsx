import { useState, type FormEvent } from "react";
import { KeyRound } from "lucide-react";
import { api } from "../api";
import { errorMessage } from "../errors";
import { Modal } from "./Modal";

const MIN_LENGTH = 6;

interface ChangePasswordModalProps {
  onClose: () => void;
}

export function ChangePasswordModal({ onClose }: ChangePasswordModalProps) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setNotice("");
    if (newPassword.length < MIN_LENGTH) {
      setError(`Le nouveau mot de passe doit contenir au moins ${MIN_LENGTH} caractères.`);
      return;
    }
    if (newPassword !== confirm) {
      setError("Les deux nouveaux mots de passe ne correspondent pas.");
      return;
    }
    if (newPassword === currentPassword) {
      setError("Le nouveau mot de passe doit être différent de l'actuel.");
      return;
    }
    setBusy(true);
    try {
      await api.auth.changePassword({
        current_password: currentPassword,
        new_password: newPassword,
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirm("");
      setNotice("Votre mot de passe a été modifié. Il sera demandé à la prochaine connexion.");
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Changer mon mot de passe" onClose={onClose} className="modal-password">
      <form className="form" onSubmit={(event) => void submit(event)}>
        <div className="form-fields">
          {error && <div className="error-banner">{error}</div>}
          {notice && <div className="info-banner">{notice}</div>}
          <div className="password-fields">
            <label>
              <span>Mot de passe actuel *</span>
              <input
                type="password"
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
                placeholder="Votre mot de passe actuel"
                autoComplete="current-password"
                required
                autoFocus
              />
            </label>
            <label>
              <span>Nouveau mot de passe *</span>
              <input
                type="password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                placeholder={`${MIN_LENGTH} caractères minimum`}
                autoComplete="new-password"
                minLength={MIN_LENGTH}
                required
                disabled={Boolean(notice)}
              />
            </label>
            <label>
              <span>Confirmer le nouveau mot de passe *</span>
              <input
                type="password"
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                placeholder="Répétez le nouveau mot de passe"
                autoComplete="new-password"
                minLength={MIN_LENGTH}
                required
                disabled={Boolean(notice)}
              />
            </label>
          </div>
          <div className="form-hint">
            Le mot de passe est enregistré de façon sécurisée (scrypt + sel aléatoire).
          </div>
        </div>
        <footer className="form-actions">
          <button type="button" className="secondary" onClick={onClose}>
            {notice ? "Fermer" : "Annuler"}
          </button>
          {!notice && (
            <button type="submit" className="primary with-icon" disabled={busy}>
              <KeyRound size={16} />
              {busy ? "Enregistrement…" : "Changer le mot de passe"}
            </button>
          )}
        </footer>
      </form>
    </Modal>
  );
}
