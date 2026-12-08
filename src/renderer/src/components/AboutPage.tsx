import { useEffect, useState } from "react";
import { Mail, MapPin, PackageCheck, Sparkles } from "lucide-react";
import type { AppInfo } from "@shared/types";
import { api } from "../api";
import { brandLogo } from "../brand";

const AUTHOR = "Adiel Micah RANAIVOJAONA";
const ROLE = "Fondateur & développeur";
const EMAIL = "adielmicah@gmail.com";

const PILLARS = [
  {
    title: "100 % local",
    detail: "Vos données restent sur votre poste, sans compte en ligne ni dépendance au réseau.",
    icon: <MapPin size={17} />,
  },
  {
    title: "Pensé pour le terrain",
    detail: "Catalogue, stock FIFO, ventes, achats, dépenses et caisse dans un seul outil.",
    icon: <Sparkles size={17} />,
  },
  {
    title: "Fiable",
    detail: "Mouvements tracés, journées de caisse verrouillées et sauvegardes automatiques.",
    icon: <PackageCheck size={17} />,
  },
];

export default function AboutPage() {
  const [info, setInfo] = useState<AppInfo | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.app
      .info()
      .then((data) => {
        if (!cancelled) setInfo(data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="about-page">
      <section className="about-hero">
        <img className="about-logo" src={brandLogo} alt="NovaChrono" />
        <p className="about-tagline">
          Catalogue, stock FIFO, ventes, achats, dépenses et caisse — une gestion locale, rapide
          et fiable.
        </p>
        <div className="about-meta">
          <span className="about-chip">Version {info?.version ?? "…"}</span>
          <span className="about-chip">Application desktop</span>
          <span className="about-chip">Données locales SQLite</span>
        </div>
      </section>

      <section className="about-signature-card">
        <span className="about-kicker">Signé par</span>
        <p className="about-signature">{AUTHOR}</p>
        <span className="about-role">{ROLE}</span>
        <a
          className="about-email"
          href={`mailto:${EMAIL}`}
          onClick={(event) => {
            event.preventDefault();
            void api.app.openExternal(`mailto:${EMAIL}`).catch(() => undefined);
          }}
        >
          <Mail size={15} /> {EMAIL}
        </a>
      </section>

      <section className="about-pillars">
        {PILLARS.map((pillar) => (
          <article className="about-pillar" key={pillar.title}>
            <span className="about-pillar-icon">{pillar.icon}</span>
            <strong>{pillar.title}</strong>
            <p>{pillar.detail}</p>
          </article>
        ))}
      </section>

      <footer className="about-footer">
        <span>© {new Date().getFullYear()} NovaChrono — Tous droits réservés.</span>
        <span>Conçu et développé par {AUTHOR}.</span>
      </footer>
    </div>
  );
}
