// Blitzchecker Plus – Abo-Status von RevenueCat übernehmen (läuft mit Service-Rolle).
// Zwei Wege, beide gleichen den Status über die RevenueCat-REST-API ab (Quelle der Wahrheit):
//  1. Webhook von RevenueCat: Kopf „Authorization: Bearer <RC_WEBHOOK_AUTH>“ (im RevenueCat-Dashboard eingetragen).
//  2. App nach dem Kauf: Aufruf mit Supabase-Sitzung und { action: "sync" } → gleicht die eigene Familie ab.
// RevenueCat-App-User-ID = families.id (alle Eltern einer Familie teilen sich das Abo).
// Secrets: RC_SECRET_API_KEY (RevenueCat, geheimer API-Schlüssel), RC_WEBHOOK_AUTH, optional RC_ENTITLEMENT (Standard „plus“).
// Testkäufe (Sandbox) werden ignoriert, außer RC_ALLOW_SANDBOX=true – nur lokal setzen, nie in Produktion.
import { createClient } from "@supabase/supabase-js";
import { plusFromSubscriber } from "./status.js";

const ALLOWED_ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") ?? "*").split(",").map((s) => s.trim());
const ENTITLEMENT = Deno.env.get("RC_ENTITLEMENT") ?? "plus";
const ALLOW_SANDBOX = Deno.env.get("RC_ALLOW_SANDBOX") === "true";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cors(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  const allow = ALLOWED_ORIGINS.includes("*") ? "*" : (ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0]);
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
const json = (req: Request, status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });

function safeEqual(a: string, b: string) {
  if (!a || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

type Plus = { active: boolean; expires_at: string | null; cancelled_at: string | null; billing_issue_at: string | null; product_id: string | null; store: string | null; environment: string | null; management_url: string | null };

/** Aktuellen Stand bei RevenueCat abfragen (GET /v1/subscribers/{id}). */
export async function fetchPlus(appUserId: string, apiKey: string, fetcher = fetch): Promise<Plus> {
  const res = await fetcher(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(appUserId)}`, {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`RevenueCat ${res.status}`);
  const sub = (await res.json())?.subscriber ?? {};
  return plusFromSubscriber(sub, { entitlement: ENTITLEMENT, allowSandbox: ALLOW_SANDBOX });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, 405, { error: "Methode nicht erlaubt." });

  const url = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY");
  const rcKey = Deno.env.get("RC_SECRET_API_KEY") ?? "";
  const hookAuth = Deno.env.get("RC_WEBHOOK_AUTH") ?? "";
  if (!serviceKey) return json(req, 500, { error: "Server nicht konfiguriert." });
  if (!rcKey) return json(req, 503, { error: "Plus ist noch nicht eingerichtet." });
  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  let body: Record<string, any>;
  try { body = await req.json(); } catch { return json(req, 400, { error: "Ungültige Anfrage." }); }
  const bearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");

  // Welche Familien abgleichen?
  let families: string[] = [];
  if (hookAuth && safeEqual(bearer, hookAuth)) {
    const ev = body.event ?? {};
    families = [ev.app_user_id, ev.original_app_user_id, ...(ev.aliases ?? []), ...(ev.transferred_from ?? []), ...(ev.transferred_to ?? [])]
      .filter((x): x is string => typeof x === "string" && UUID_RE.test(x));
    families = [...new Set(families)];
  } else if (body.action === "sync" && bearer) {
    const { data: u, error } = await db.auth.getUser(bearer);
    if (error || !u?.user) return json(req, 401, { error: "Sitzung ungültig. Bitte neu anmelden." });
    const { data: m, error: mErr } = await db.from("members").select("family_id").eq("user_id", u.user.id).maybeSingle();
    if (mErr) { console.error("billing members", mErr); return json(req, 500, { error: "Familie konnte nicht geladen werden." }); }
    if (!m) return json(req, 403, { error: "Kein Familienkonto." });
    families = [m.family_id];
  } else {
    return json(req, 401, { error: "Nicht erlaubt." });
  }

  const results: Record<string, unknown> = {};
  for (const fid of families) {
    const { data: fam, error: fErr } = await db.from("families").select("id").eq("id", fid).maybeSingle();
    // Datenbankfehler nicht als „unbekannte Familie“ werten: mit 500 versucht RevenueCat es später erneut
    if (fErr) { console.error("billing families", fid, fErr); return json(req, 500, { error: "Familie konnte nicht geladen werden." }); }
    if (!fam) continue; // fremde/alte IDs ignorieren (z. B. anonyme RevenueCat-IDs)
    try {
      const p = await fetchPlus(fid, rcKey);
      const { error } = await db.from("family_plus").upsert({ family_id: fid, ...p, updated_at: new Date().toISOString() }, { onConflict: "family_id" });
      if (error) throw error;
      results[fid] = p.active;
    } catch (e) {
      console.error("billing sync", fid, e);
      return json(req, 502, { error: "Abo-Status konnte nicht abgefragt werden. Bitte später erneut versuchen." });
    }
  }
  return json(req, 200, { ok: true, synced: results });
});
