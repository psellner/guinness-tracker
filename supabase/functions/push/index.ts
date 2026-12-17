// Sláinte – Push-Benachrichtigungen
// Wird von Datenbank-Triggern, einem Cron-Job (alle 15 min) und für Test-Pushes von der App aufgerufen.
import { createClient } from "npm:@supabase/supabase-js@2";
import * as webpush from "jsr:@negrel/webpush@0.5.0";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const DEFAULT_PREFS: Record<string, boolean> = {
  meetup_new: true, meetup_fixed: true, meetup_reminder: true, meetup_nag: true, pub_live: true, photo: false,
  comment: true, downvote: true,
};
const ROLLOVER_H = 6;          // ein Abend geht bis 6 Uhr früh
const REMINDER_BEFORE_H = 3;   // Erinnerung so viele Stunden vor dem Termin
const NAG_AFTER_H = 24;        // Nachfragen, wenn nach so vielen Stunden noch keine Stimme da ist
const PUB_FRESH_MIN = 45;      // nur frische Guinness lösen „ist gerade im …“ aus

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-push-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

type Payload = { title: string; body: string; url?: string; tag?: string };

// ---------- Konfiguration ----------
let cfgCache: Record<string, string> | null = null;
async function cfg() {
  if (cfgCache) return cfgCache;
  const { data, error } = await sb.from("app_config").select("key, value");
  if (error) throw error;
  cfgCache = Object.fromEntries((data ?? []).map((r) => [r.key, r.value]));
  return cfgCache;
}

let appServer: webpush.ApplicationServer | null = null;
async function server() {
  if (appServer) return appServer;
  const c = await cfg();
  const vapidKeys = await webpush.importVapidKeys(JSON.parse(c.vapid_keys), { extractable: false });
  appServer = await webpush.ApplicationServer.new({
    contactInformation: c.push_contact || "https://psellner.github.io/guinness-tracker/",
    vapidKeys,
  });
  return appServer;
}

// ---------- Zeit ----------
async function zone() { return (await cfg()).timezone || "Europe/Vienna"; }
const fmtDate = (ts: string, tz: string) =>
  new Date(ts).toLocaleDateString("de-AT", { timeZone: tz, weekday: "short", day: "numeric", month: "short" });
const fmtTime = (ts: string, tz: string) =>
  new Date(ts).toLocaleTimeString("de-AT", { timeZone: tz, hour: "2-digit", minute: "2-digit" });
const localDay = (ts: string | number, tz: string) => new Date(ts).toLocaleDateString("sv-SE", { timeZone: tz });
const nightKey = (ts: string | number, tz: string) => localDay(new Date(ts).getTime() - ROLLOVER_H * 3600e3, tz);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- Hilfen ----------
async function claim(key: string) {
  const { error } = await sb.from("notify_log").insert({ key });
  if (!error) return true;
  if (error.code === "23505") return false;
  throw error;
}

async function members() {
  const { data, error } = await sb.from("profiles").select("id, username, notify");
  if (error) throw error;
  return data ?? [];
}

async function pubName(id: number | null) {
  if (!id) return null;
  const { data } = await sb.from("pubs").select("name").eq("id", id).maybeSingle();
  return data?.name ?? null;
}

async function send(userIds: string[], pref: string, payload: Payload) {
  const ids = [...new Set(userIds)];
  if (!ids.length) return 0;
  const { data: profs } = await sb.from("profiles").select("id, notify").in("id", ids);
  const allowed = (profs ?? [])
    .filter((p) => ({ ...DEFAULT_PREFS, ...(p.notify ?? {}) })[pref] !== false)
    .map((p) => p.id);
  if (!allowed.length) return 0;
  const { data: subs } = await sb.from("push_subscriptions").select("id, endpoint, p256dh, auth").in("user_id", allowed);
  if (!subs?.length) return 0;

  const as = await server();
  const message = JSON.stringify(payload);
  let ok = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      await as.subscribe({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } })
        .pushTextMessage(message, { ttl: 6 * 3600, urgency: webpush.Urgency.High });
      ok++;
      await sb.from("push_subscriptions").update({ last_used: new Date().toISOString() }).eq("id", s.id);
    } catch (e) {
      const status = (e as { response?: Response }).response?.status;
      if (status === 404 || status === 410) {
        await sb.from("push_subscriptions").delete().eq("id", s.id); // Gerät hat sich abgemeldet
      } else {
        const detail = await (e as { response?: Response }).response?.text().catch(() => "");
        console.error("push failed", status ?? "", String(e), detail ?? "");
      }
    }
  }));
  return ok;
}

// ---------- Ereignisse ----------
async function onMeetupNew(id: number) {
  await sleep(5000); // Termine werden direkt nach dem Termin angelegt; Einzeltermine werden sofort fixiert
  const { data: m } = await sb.from("meetups").select("*").eq("id", id).maybeSingle();
  if (!m || m.status !== "open") return 0;
  if (!(await claim(`meetup_new:${id}`))) return 0;
  const { count } = await sb.from("meetup_options").select("id", { count: "exact", head: true }).eq("meetup_id", id);
  const all = await members();
  const who = all.find((p) => p.id === m.created_by)?.username ?? "Jemand";
  const pub = await pubName(m.pub_id);
  const n = count ?? 0;
  return send(all.map((p) => p.id).filter((u) => u !== m.created_by), "meetup_new", {
    title: "📅 Neuer Terminvorschlag",
    body: `${who} schlägt „${m.title}“ vor${pub ? ` im ${pub}` : ""}${n ? ` – ${n} ${n === 1 ? "Termin" : "Termine"} zur Auswahl` : ""}. Stimm ab!`,
    url: "#/termine",
    tag: `meetup-${id}`,
  });
}

async function onMeetupFixed(id: number) {
  const { data: m } = await sb.from("meetups").select("*").eq("id", id).maybeSingle();
  if (!m || m.status !== "fixed" || !m.fixed_option_id) return 0;
  if (!(await claim(`meetup_fixed:${id}:${m.fixed_option_id}`))) return 0;
  const { data: o } = await sb.from("meetup_options").select("starts_at").eq("id", m.fixed_option_id).maybeSingle();
  if (!o) return 0;
  const tz = await zone();
  const pub = await pubName(m.pub_id);
  const all = await members();
  return send(all.map((p) => p.id).filter((u) => u !== m.created_by), "meetup_fixed", {
    title: `✅ Fix: ${m.title}`,
    body: `${fmtDate(o.starts_at, tz)} um ${fmtTime(o.starts_at, tz)}${pub ? ` im ${pub}` : ""}. Bist du dabei?`,
    url: "#/termine",
    tag: `meetup-${id}`,
  });
}

async function onPint(id: number, photoOnly = false) {
  const { data: p } = await sb.from("pints").select("id, user_id, pub_id, photo_path, drunk_at").eq("id", id).maybeSingle();
  if (!p) return 0;
  const all = await members();
  const who = all.find((u) => u.id === p.user_id)?.username ?? "Jemand";
  const others = all.map((u) => u.id).filter((u) => u !== p.user_id);
  let sent = 0;

  if (p.photo_path && (await claim(`photo:${id}`))) {
    sent += await send(others, "photo", { title: "📸 Neues Foto", body: `${who} hat ein Guinness-Foto gepostet`, url: "#/feed", tag: `photo-${id}` });
  }
  if (photoOnly || !p.pub_id) return sent;

  // „… ist gerade im Pub“: höchstens einmal pro Pub und Abend, nur für frische Einträge
  if (Date.now() - new Date(p.drunk_at).getTime() > PUB_FRESH_MIN * 60e3) return sent;
  const tz = await zone();
  if (!(await claim(`pub:${nightKey(p.drunk_at, tz)}:${p.pub_id}`))) return sent;
  const pub = await pubName(p.pub_id);
  sent += await send(others, "pub_live", {
    title: "🍺 Guinness-Alarm",
    body: `${who} ist gerade im ${pub ?? "Pub"}. Kommst du auch?`,
    url: `#/pub/${p.pub_id}`,
    tag: `pub-${p.pub_id}`,
  });
  return sent;
}

async function onComment(id: number) {
  const { data: c } = await sb.from("photo_comments").select("id, pint_id, user_id, body").eq("id", id).maybeSingle();
  if (!c) return 0;
  if (!(await claim(`comment:${id}`))) return 0;
  const { data: p } = await sb.from("pints").select("user_id").eq("id", c.pint_id).maybeSingle();
  if (!p) return 0;
  const { data: thread } = await sb.from("photo_comments").select("user_id").eq("pint_id", c.pint_id);
  const all = await members();
  const who = all.find((u) => u.id === c.user_id)?.username ?? "Jemand";
  const text = c.body.length > 90 ? `${c.body.slice(0, 87)}…` : c.body;
  const others = [...new Set((thread ?? []).map((t) => t.user_id))].filter((u) => u !== c.user_id && u !== p.user_id);
  let sent = 0;
  if (p.user_id !== c.user_id) {
    sent += await send([p.user_id], "comment", { title: "💬 Kommentar zu deinem Foto", body: `${who}: „${text}“`, url: "#/feed", tag: `comment-${c.pint_id}` });
  }
  sent += await send(others, "comment", { title: "💬 Neuer Kommentar", body: `${who}: „${text}“`, url: "#/feed", tag: `comment-${c.pint_id}` });
  return sent;
}

async function onDownvote(pintId: number, userId: string) {
  if (!(await claim(`downvote:${pintId}:${userId}`))) return 0;
  const { data: p } = await sb.from("pints").select("user_id").eq("id", pintId).maybeSingle();
  if (!p || p.user_id === userId) return 0;
  const all = await members();
  const who = all.find((u) => u.id === userId)?.username ?? "Jemand";
  return send([p.user_id], "downvote", {
    title: "💩 Super-Downvote!",
    body: `${who} hat deinem Guinness-Foto den Super-Downvote des Tages verpasst.`,
    url: "#/feed",
    tag: `downvote-${pintId}`,
  });
}

async function onCron() {
  const tz = await zone();
  const now = Date.now();
  const all = await members();
  let sent = 0;

  // Erinnerung vor fixierten Terminen
  const { data: fixed } = await sb.from("meetups").select("id, title, pub_id, fixed_option_id").eq("status", "fixed").not("fixed_option_id", "is", null);
  if (fixed?.length) {
    const { data: opts } = await sb.from("meetup_options").select("id, starts_at").in("id", fixed.map((m) => m.fixed_option_id));
    for (const m of fixed) {
      const o = opts?.find((x) => x.id === m.fixed_option_id);
      if (!o) continue;
      const start = new Date(o.starts_at).getTime();
      if (start <= now || start - now > REMINDER_BEFORE_H * 3600e3) continue;
      if (!(await claim(`reminder:${m.id}:${o.id}`))) continue;
      const { data: votes } = await sb.from("meetup_votes").select("user_id, vote").eq("option_id", o.id);
      const pub = await pubName(m.pub_id);
      const when = `${localDay(start, tz) === localDay(now, tz) ? "Heute" : fmtDate(o.starts_at, tz)} ${fmtTime(o.starts_at, tz)}${pub ? ` im ${pub}` : ""}`;
      const yes = (votes ?? []).filter((v) => v.vote === 2).map((v) => v.user_id);
      const no = new Set((votes ?? []).filter((v) => v.vote === 0).map((v) => v.user_id));
      const undecided = all.map((p) => p.id).filter((u) => !yes.includes(u) && !no.has(u));
      sent += await send(yes, "meetup_reminder", { title: `⏰ ${m.title}`, body: `${when} – bis später! 🍺`, url: "#/termine", tag: `meetup-${m.id}` });
      sent += await send(undecided, "meetup_reminder", { title: `⏰ ${m.title}`, body: `${when} – ${yes.length} dabei. Bist du auch dabei?`, url: "#/termine", tag: `meetup-${m.id}` });
    }
  }

  // Nachfragen bei offenen Abstimmungen
  const { data: open } = await sb.from("meetups").select("id, title, created_by, created_at").eq("status", "open")
    .lt("created_at", new Date(now - NAG_AFTER_H * 3600e3).toISOString());
  for (const m of open ?? []) {
    const { data: opts } = await sb.from("meetup_options").select("id, starts_at").eq("meetup_id", m.id);
    if (!opts?.some((o) => new Date(o.starts_at).getTime() > now)) continue;
    const { data: votes } = await sb.from("meetup_votes").select("user_id").in("option_id", opts.map((o) => o.id));
    const voted = new Set((votes ?? []).map((v) => v.user_id));
    for (const p of all) {
      if (p.id === m.created_by || voted.has(p.id)) continue;
      if (!(await claim(`nag:${m.id}:${p.id}`))) continue;
      sent += await send([p.id], "meetup_nag", { title: "🗳️ Du hast noch nicht abgestimmt", body: `„${m.title}“ – wann passt's dir?`, url: "#/termine", tag: `meetup-${m.id}` });
    }
  }

  // Protokoll klein halten
  await sb.from("notify_log").delete().lt("created_at", new Date(now - 60 * 86400e3).toISOString());
  return sent;
}

// ---------- Einstieg ----------
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  let body: { type?: string; id?: number; pint_id?: number; user_id?: string } = {};
  try { body = await req.json(); } catch { /* leer */ }

  try {
    const c = await cfg();
    const fromServer = !!c.push_secret && req.headers.get("x-push-secret") === c.push_secret;

    // Test-Push aus der App: nur an die eigenen Geräte
    if (!fromServer) {
      if (body.type !== "test") return json({ error: "forbidden" }, 403);
      const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
      const { data, error } = await sb.auth.getUser(token);
      if (error || !data.user) return json({ error: "unauthorized" }, 401);
      const sent = await send([data.user.id], "__test", {
        title: "Sláinte! 🍺", body: "Benachrichtigungen funktionieren.", url: "#/me", tag: "test",
      });
      return json({ ok: true, sent });
    }

    let sent = 0;
    switch (body.type) {
      case "meetup_new": sent = await onMeetupNew(Number(body.id)); break;
      case "meetup_fixed": sent = await onMeetupFixed(Number(body.id)); break;
      case "pint": sent = await onPint(Number(body.id)); break;
      case "photo": sent = await onPint(Number(body.id), true); break;
      case "cron": sent = await onCron(); break;
      case "comment": sent = await onComment(Number(body.id)); break;
      case "downvote": sent = await onDownvote(Number(body.pint_id), String(body.user_id)); break;
      case "selftest": sent = await send([String(body.user_id)], "__test", { title: "Sláinte! 🍺", body: "Selbsttest", url: "#/me", tag: "test" }); break;
      case "ping": {
        await server();
        const { count } = await sb.from("push_subscriptions").select("id", { count: "exact", head: true });
        return json({ ok: true, vapid: "ok", subscriptions: count ?? 0 });
      }
      default: return json({ error: "unknown type" }, 400);
    }
    return json({ ok: true, sent });
  } catch (e) {
    console.error(e);
    return json({ error: String(e) }, 500);
  }
});
