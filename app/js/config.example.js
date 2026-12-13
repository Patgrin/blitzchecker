// Vorlage. Die echte Datei js/config.js wird beim Bereitstellen (GitHub Action) aus
// Repository-Variablen erzeugt oder lokal per `npm run config:local` angelegt.
// Der „Publishable/Anon Key“ ist für Browser bestimmt und kein Geheimnis – Schutz erfolgt über RLS.
export default {
  supabaseUrl: 'https://DEIN-PROJEKT.supabase.co',
  supabaseKey: 'sb_publishable_...',
  childEmailDomain: 'kinder.lernheld.invalid',
  vapidPublicKey: '', // öffentlicher VAPID-Schlüssel für Push (npm run push:keys); leer = Push aus
  revenuecatKey: '', // öffentlicher RevenueCat-Web-Billing-Schlüssel (rcb_…); leer = „Plus bald verfügbar“
  registrationOpen: false, // true = neue Familien können sich registrieren („Neu einrichten“)
};
