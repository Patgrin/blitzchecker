// Blitzchecker – Versand von Push-Benachrichtigungen (läuft mit Service-Rolle).
// Wird von der Datenbank (pg_net) mit dem Kopf „x-push-secret“ angestoßen, holt offene Nachrichten
// über push_claim, verschickt sie an alle Geräte des Empfängers und meldet das Ergebnis über push_done.
// Secrets: PUSH_SECRET, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:…);
// optional für die iOS-App: APNS_KEY_ID, APNS_TEAM_ID, APNS_BUNDLE_ID, APNS_PRIVATE_KEY, APNS_SANDBOX=1.
import { createClient } from "@supabase/supabase-js";
import { importVapid, sendApns, sendWebPush } from "./webpush.js";

type Sub = { id: string; kind: "web" | "apns"; endpoint: string; p256dh: string | null; auth: string | null };
type Msg = { id: number; title: string; body: string; url: string; tag: string | null; subs: Sub[] };

function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Methode nicht erlaubt.", { status: 405 });
  const secret = Deno.env.get("PUSH_SECRET") ?? "";
  if (!secret || !safeEqual(req.headers.get("x-push-secret") ?? "", secret)) return new Response("Nicht erlaubt.", { status: 401 });

  const url = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY");
  if (!serviceKey) return new Response("Server nicht konfiguriert.", { status: 500 });
  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const vapidPub = Deno.env.get("VAPID_PUBLIC_KEY"), vapidPriv = Deno.env.get("VAPID_PRIVATE_KEY");
  const vapid = vapidPub && vapidPriv ? await importVapid(vapidPub, vapidPriv) : null;
  const subject = Deno.env.get("VAPID_SUBJECT") ?? "mailto:support@example.invalid";
  const apnsKey = Deno.env.get("APNS_PRIVATE_KEY");
  const apns = apnsKey ? {
    keyId: Deno.env.get("APNS_KEY_ID")!, teamId: Deno.env.get("APNS_TEAM_ID")!, bundleId: Deno.env.get("APNS_BUNDLE_ID")!,
    privateKeyPem: apnsKey, sandbox: Deno.env.get("APNS_SANDBOX") === "1",
  } : null;

  const stats = { messages: 0, delivered: 0, failed: 0, gone: 0 };
  for (let round = 0; round < 5; round++) {
    const { data, error } = await db.rpc("push_claim", { p_limit: 100 });
    if (error) { console.error("push_claim", error); return new Response("Fehler", { status: 500 }); }
    const batch = (data ?? []) as Msg[];
    if (!batch.length) break;
    const sent: number[] = [], failed: { id: number; error: string }[] = [], gone: string[] = [], ok: string[] = [];
    await Promise.all(batch.map(async (m) => {
      stats.messages++;
      const payload = { title: m.title, body: m.body, url: m.url, tag: m.tag };
      let anyOk = false, lastErr = "";
      const live = m.subs.filter((s) => (s.kind === "web" ? vapid : apns));
      await Promise.all(live.map(async (s) => {
        try {
          const r = s.kind === "web" ? await sendWebPush(s, payload, { vapid: vapid!, subject }) : await sendApns(s, payload, { apns: apns! });
          if (r.ok) { anyOk = true; ok.push(s.id); stats.delivered++; }
          else if (r.gone) { gone.push(s.id); stats.gone++; }
          else { lastErr = r.error ?? String(r.status); stats.failed++; }
        } catch (e) { lastErr = String((e as Error)?.message ?? e); stats.failed++; }
      }));
      // Zugestellt, wenn mindestens ein Gerät erreicht wurde oder keines mehr übrig ist; sonst später erneut.
      if (anyOk || !lastErr) sent.push(m.id); else failed.push({ id: m.id, error: lastErr });
    }));
    const done = await db.rpc("push_done", { p_sent: sent, p_failed: failed, p_gone: gone, p_ok: ok });
    if (done.error) { console.error("push_done", done.error); return new Response("Fehler", { status: 500 }); }
    if (batch.length < 100) break;
  }
  return new Response(JSON.stringify(stats), { headers: { "Content-Type": "application/json" } });
});
