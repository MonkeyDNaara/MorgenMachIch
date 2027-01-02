import type { Metadata } from "next";
import Link from "next/link";
import LegalPage from "@/features/site/components/LegalPage";
import { PRIVACY_UPDATED, PROVIDER } from "@/features/site/lib/legal";

export const metadata: Metadata = {
  title: "Datenschutz",
  robots: { index: false },
};

/**
 * `/datenschutz` (#378, #563): privacy notice for the app with accounts —
 * data in the user's account on Neon (Frankfurt), sign-in via Neon Auth with
 * session cookies, hosting logs at Render, a few display settings in the
 * browser, no tracking. Self-service account deletion follows with #330.
 */
export default function DatenschutzPage() {
  return (
    <LegalPage
      title="Datenschutzerklärung"
      intro="Privacy notice: your tasks, labels and settings are stored in your account on servers in Frankfurt. Sign-in uses a session cookie. No tracking."
    >
      <h2>Verantwortlicher</h2>
      <p>
        {PROVIDER.name}, {PROVIDER.street}, {PROVIDER.city}, {PROVIDER.country} — E-Mail:{" "}
        <a href={`mailto:${PROVIDER.email}`}>{PROVIDER.email}</a> (siehe{" "}
        <Link href="/impressum">Impressum</Link>).
      </p>

      <h2>Dein Konto</h2>
      <p>
        Für die Nutzung brauchst du ein Konto. Bei der Registrierung bestätigst du deine
        E-Mail-Adresse mit einem Code, den Neon Auth dir per E-Mail schickt. Gespeichert werden
        deine E-Mail-Adresse und dein Passwort, nur als Hash und nie im Klartext. Die Anmeldung
        läuft über Neon Auth, einen Dienst der Neon, Inc. (USA). Auch zum Zurücksetzen des Passworts
        schickt Neon Auth dir einen Code per E-Mail. Zum Schutz vor Missbrauch zählt der Server bei
        Anmeldung, Registrierung und Passwort-Reset die Versuche je IP-Adresse und E-Mail-Adresse,
        nur im Arbeitsspeicher und nur für das Zeitfenster des Limits (15 Minuten bzw. eine Stunde).
        Danach werden sie nicht mehr verwendet und spätestens beim nächsten Neustart des Servers
        gelöscht.
      </p>

      <h2>Deine Daten</h2>
      <p>
        Aufgaben, Labels, Wiederholungen und Einstellungen speichert die App in deinem Konto in
        einer Datenbank von Neon, Inc. Die Server stehen in Frankfurt am Main (AWS Europe Central
        1). Dazu kommen Dashboard-Einträge: Rückblicke, Hinweise, Notizen und Vorschläge. Neue
        entstehen derzeit nur im Konto des Betreibers, durch ihn oder seine Automatisierungen über
        die API; in ein anderes Konto kommen Rückblicke, Hinweise und Notizen nur, wenn du eine
        Backup-Datei importierst, die welche enthält. Nur du kannst über dein Konto auf diese Daten
        zugreifen. API-Schlüssel, die du für eigene Automatisierungen anlegst, werden nur als Hash
        gespeichert und lassen sich jederzeit widerrufen.
      </p>

      <h2>Im Browser</h2>
      <p>
        Nur Darstellungseinstellungen (z. B. das Farbschema) und der Zeitpunkt deines letzten
        Exports bleiben in deinem Browser (localStorage). Ein Service Worker legt Programmdateien
        und Seiten im Browser-Cache ab, damit die App schneller lädt; deine Aufgaben werden dort
        nicht gespeichert.
      </p>

      <h2>Cookies</h2>
      <p>
        Für die Anmeldung setzt die App Session-Cookies. Sie sind technisch notwendig, damit du
        angemeldet bleibst (§ 25 Abs. 2 Nr. 2 TDDDG), und werden beim Abmelden gelöscht. Andere
        Cookies, Analyse- oder Tracking-Dienste gibt es nicht. Schriftarten werden von dieser
        Website selbst ausgeliefert, nicht von Google. Links zu GitHub und LinkedIn sind einfache
        Links: Erst wenn du sie anklickst, gelten die Datenschutzregeln dieser Anbieter.
      </p>

      <h2>Hosting und Server-Logs</h2>
      <p>
        Die Website wird bei Render Services, Inc. (USA) gehostet; der Server steht in Frankfurt am
        Main (EU). Beim Aufruf einer Seite verarbeitet Render technisch notwendige Daten in
        Server-Logs, insbesondere IP-Adresse, Zeitpunkt, aufgerufene Adresse und Browser-Kennung
        (User-Agent). Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO — das berechtigte Interesse an
        einem sicheren und stabilen Betrieb der Website. Mit Render besteht ein
        Auftragsverarbeitungsvertrag (Data Processing Addendum); Render ist unter dem EU-US Data
        Privacy Framework zertifiziert.
      </p>

      <h2>Rechtsgrundlage</h2>
      <p>
        Konto und gespeicherte Daten: Art. 6 Abs. 1 lit. b DSGVO (Bereitstellung der App, die du
        nutzt). Server-Logs und Missbrauchsschutz: Art. 6 Abs. 1 lit. f DSGVO (sicherer Betrieb).
      </p>

      <h2>Export und Löschen</h2>
      <p>
        Unter Einstellungen → „Export backup“ lädst du deine Aufgaben, Labels, Wiederholungen und
        Einstellungen als Datei herunter, dazu Rückblicke, Hinweise und Notizen vom Dashboard, aber
        keine Vorschläge und wartenden Punkte. „Delete all data“ löscht alle Aufgaben, Labels,
        Wiederholungen und Dashboard-Einträge sofort und endgültig. Trainingsdaten gibt es derzeit
        nur im Konto des Betreibers: „Delete all data“ löscht sie mit, „Export backup“ enthält sie
        nicht. Der Betreiber lädt sie mit „Export training“ als eigene Datei herunter.
      </p>
      <p>
        Einzeln gelöschte Dashboard-Einträge werden sofort endgültig entfernt. Einzeln gelöschte
        Aufgaben, Labels und Wiederholungen sowie Dashboard-Einträge, die vor Einführung dieser
        Regel gelöscht wurden, sind zunächst nur als gelöscht markiert. Nach 30 Tagen entfernt eine
        automatische Bereinigung sie endgültig; sie läuft einmal am Tag, sobald die App genutzt
        wird. Bei sehr vielen gelöschten Aufgaben, Labels und Wiederholungen werden die ältesten
        schon früher endgültig entfernt. Ein einzeln gelöschter Termin einer Wiederholung bleibt
        auch nach 30 Tagen markiert, solange sein Datum nicht vorbei ist, damit er nicht neu
        angelegt wird. Einzeln gelöschte Trainingsdaten bleiben gespeichert, bis du „Delete all
        data“ nutzt.
      </p>
      <p>
        Um dein Konto selbst zu löschen, schreib eine E-Mail an die oben genannte Adresse; ich
        lösche es dann mit allen Daten.
      </p>

      <h2>Deine Rechte</h2>
      <p>Du hast das Recht auf</p>
      <ul>
        <li>Auskunft (Art. 15 DSGVO),</li>
        <li>Berichtigung (Art. 16 DSGVO),</li>
        <li>Löschung (Art. 17 DSGVO),</li>
        <li>Einschränkung der Verarbeitung (Art. 18 DSGVO),</li>
        <li>Widerspruch gegen die Verarbeitung (Art. 21 DSGVO).</li>
      </ul>
      <p>
        Wende dich dafür an die oben genannte E-Mail-Adresse. Außerdem kannst du dich bei einer
        Datenschutz-Aufsichtsbehörde beschweren, zum Beispiel beim Landesbeauftragten für
        Datenschutz und Informationsfreiheit Mecklenburg-Vorpommern.
      </p>

      <p className="text-sm text-subtle">Stand: {PRIVACY_UPDATED}</p>
    </LegalPage>
  );
}
