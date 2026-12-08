import { useState, type FormEvent } from "react";
import { LogIn, UserPlus } from "lucide-react";
import { useAuth } from "../auth";
import { brandIcon } from "../brand";
import { errorMessage } from "../errors";

export default function LoginPage() {
  const { needsSetup, login, setup } = useAuth();
  const [username, setUsername] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const isSetup = needsSetup;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (isSetup && password !== confirm) {
      setError("Les deux mots de passe ne correspondent pas.");
      return;
    }
    setBusy(true);
    try {
      if (isSetup) {
        await setup({ username: username.trim(), full_name: fullName.trim(), password });
      } else {
        await login({ username: username.trim(), password, remember });
      }
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-shell">
      <div className="login-brand">
        <div className="login-logo">
          <img src={brandIcon} alt="NovaChrono" />
        </div>
        <div>
          <strong>NovaChrono</strong>
          <span>Catalogue, stock et caisse</span>
        </div>
      </div>

      <form className="login-card" onSubmit={(event) => void submit(event)}>
        <header className="login-head">
          <h1>{isSetup ? "Créer le compte administrateur" : "Connexion"}</h1>
          <p>
            {isSetup
              ? "Premier démarrage : définissez le compte qui administrera l'application."
              : "Identifiez-vous pour accéder à votre espace de travail."}
          </p>
        </header>

        {error && <div className="error-banner">{error}</div>}

        <div className="login-fields">
          {isSetup && (
            <label>
              <span>Nom complet</span>
              <input
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
                placeholder="Ex. Adiel Micah"
                autoComplete="name"
                required
                autoFocus
              />
            </label>
          )}
          <label>
            <span>Identifiant</span>
            <input
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="Ex. admin"
              autoComplete="username"
              required
              autoFocus={!isSetup}
            />
          </label>
          <label>
            <span>Mot de passe</span>
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={isSetup ? "6 caractères minimum" : "Votre mot de passe"}
              autoComplete={isSetup ? "new-password" : "current-password"}
              required
              minLength={6}
            />
          </label>
          {isSetup && (
            <label>
              <span>Confirmer le mot de passe</span>
              <input
                type="password"
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                placeholder="Répétez le mot de passe"
                autoComplete="new-password"
                required
                minLength={6}
              />
            </label>
          )}
          {!isSetup && (
            <label className="login-remember">
              <input
                type="checkbox"
                checked={remember}
                onChange={(event) => setRemember(event.target.checked)}
              />
              <span>Se souvenir de moi pendant 4 heures</span>
            </label>
          )}
        </div>

        <button type="submit" className="primary login-submit" disabled={busy}>
          {isSetup ? <UserPlus size={16} /> : <LogIn size={16} />}
          {busy ? "Veuillez patienter..." : isSetup ? "Créer le compte" : "Se connecter"}
        </button>

        <footer className="login-footer">
          {isSetup
            ? "Ce compte recevra le rôle Administrateur et pourra créer les autres utilisateurs."
            : "Mot de passe oublié ? Un administrateur peut le réinitialiser."}
        </footer>
      </form>
    </div>
  );
}
