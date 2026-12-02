// Gestionale di cantina — funzione per gli operatori (e per gli inviti degli amministratori).
// L'operatore NON legge né scrive direttamente il database: questa funzione gli dà solo i suoi lavori
// (con i dati che servono a mostrarli) e accetta da lui solo «fatto» / «non fatto» e le segnalazioni.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const out = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const norm = (s: unknown) => String(s ?? "").trim().toLowerCase();
const txt = (s: unknown, n = 2000) => String(s ?? "").slice(0, n);
/* impostazioni che servono a mostrare i lavori (niente conti, provenienze, persone…) */
const IMP = ["azienda", "locali", "recipienti", "layout", "prodotti", "prodBase", "v", "pulizia1", "lavorazioni", "parametri", "oinosImportato",
  "fecceUnificate", "profilo", "denominazioni", "varieta", "ultimoBackup", "contiOk", "routine", "scalaFerm", "verifiche"];
const APERTI = ["dafare", "incorso"];
/* arrivo vino: all'operatore non arriva mai da chi viene il vino */
/* inventario: per contenitore { ok: true } oppure { L: litri misurati }, con il teorico visto (T), l'ora e una segnalazione facoltativa (nota) */
const invSan = (o: any) => { const r: Record<string, unknown> = {}; if (!o || typeof o !== "object") return r;
  Object.entries(o).slice(0, 3000).forEach(([k, x]: [string, any]) => { if (!k || k.length > 40 || !x || typeof x !== "object") return;
    const T = typeof x.T === "number" && isFinite(x.T) ? x.T : null, il = /^\d{4}-\d\d-\d\dT/.test(String(x.il ?? "")) ? String(x.il) : new Date().toISOString();
    const nota = txt(x.nota, 300).trim();
    if (x.ok === true) r[k] = { ok: true, T, il, ...(nota ? { nota } : {}) }; else if (typeof x.L === "number" && isFinite(x.L) && x.L >= 0 && x.L < 1e7) r[k] = { L: x.L, T, il, ...(nota ? { nota } : {}) }; }); return r; };
const pulito = (l: any) => l && l.arr ? { ...l, arr: { fornitore: "", partite: (Array.isArray(l.arr.partite) ? l.arr.partite : []).map((p: any) => ({ ...p, da: "" })) } } : l;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return out({ code: "method", message: "Usa POST" }, 405);
  const url = Deno.env.get("SUPABASE_URL")!;
  const auth = req.headers.get("Authorization") ?? "";
  const us = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
  const { data: u } = await us.auth.getUser();
  if (!u?.user) return out({ code: "not_granted", message: "Accesso non valido" }, 401);
  const adm = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: prof } = await adm.from("profili").select("nome,ruolo,attivo,email").eq("id", u.user.id).maybeSingle();
  if (!prof?.attivo) return out({ code: "not_granted", message: "Utente non abilitato" }, 403);
  let body: any;
  try { body = await req.json(); } catch (_) { return out({ code: "bad_request", message: "Richiesta non valida" }, 400); }
  const az = String(body?.azione ?? "");

  /* ---------- amministratore: invita un nuovo utente ---------- */
  if (az === "invita") {
    if (prof.ruolo !== "admin") return out({ code: "not_granted", message: "Solo un amministratore può invitare" }, 403);
    const email = norm(body.email), nome = txt(body.nome, 60).trim(), ruolo = String(body.ruolo ?? "");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return out({ code: "bad_request", message: "Email non valida" }, 400);
    if (!nome) return out({ code: "bad_request", message: "Manca il nome" }, 400);
    if (!["operatore", "dipendente", "admin"].includes(ruolo)) return out({ code: "bad_request", message: "Ruolo non valido" }, 400);
    const redirectTo = /^https:\/\/[a-z0-9.-]+(:\d+)?\/[^\s]*$/i.test(String(body.redirectTo ?? "")) ? String(body.redirectTo) : undefined;
    let id: string | null = null, inviato = false;
    const { data: gia } = await adm.from("profili").select("id").eq("email", email).maybeSingle();
    if (gia?.id) id = gia.id;
    else {
      const { data, error } = await adm.auth.admin.inviteUserByEmail(email, redirectTo ? { redirectTo } : undefined);
      if (error) return out({ code: "invite_error", message: "Invito non riuscito: " + error.message }, 400);
      id = data.user?.id ?? null; inviato = true;
    }
    if (!id) return out({ code: "invite_error", message: "Utente non creato" }, 500);
    const { error: pe } = await adm.from("profili").upsert({ id, email, nome, ruolo, attivo: true }, { onConflict: "id" });
    if (pe) return out({ code: "db_error", message: pe.message }, 500);
    return out({ ok: true, inviato, gia: !inviato });
  }

  /* ---------- amministratore: elimina definitivamente un utente (profilo e accesso) ---------- */
  if (az === "elimina") {
    if (prof.ruolo !== "admin") return out({ code: "not_granted", message: "Solo un amministratore può eliminare utenti" }, 403);
    const id = String(body.id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return out({ code: "bad_request", message: "Utente non valido" }, 400);
    if (id === u.user.id) return out({ code: "bad_request", message: "Non puoi eliminare te stesso" }, 400);
    const { data: t } = await adm.from("profili").select("id,ruolo,attivo").eq("id", id).maybeSingle();
    if (t?.ruolo === "admin") {
      const { count } = await adm.from("profili").select("id", { count: "exact", head: true }).eq("ruolo", "admin").eq("attivo", true).neq("id", id);
      if (!count) return out({ code: "bad_request", message: "È l'ultimo amministratore attivo: non si può eliminare" }, 400);
    }
    const { error: de } = await adm.from("profili").delete().eq("id", id);
    if (de) return out({ code: "db_error", message: "Non eliminato: " + de.message }, 500);
    const { error: ae } = await adm.auth.admin.deleteUser(id);
    if (ae && !/not.?found/i.test(ae.message)) return out({ code: "auth_error", message: "Profilo tolto, ma l'accesso non è stato eliminato: " + ae.message }, 500);
    return out({ ok: true });
  }

  /* ---------- da qui solo operatori ---------- */
  if (prof.ruolo !== "operatore") return out({ code: "not_granted", message: "Funzione riservata agli operatori" }, 403);
  const nome = norm(prof.nome);
  /* lavori a più persone: l.assegnati; i lavori vecchi hanno solo l.assegnato */
  const suo = (l: any) => !!l && (Array.isArray(l.assegnati) ? l.assegnati.some((x: unknown) => norm(x) === nome) : (!l.assegnatoEsterno && norm(l.assegnato) === nome));
  /* segnalazione di un altro che il responsabile ha mostrato anche a questo operatore */
  const mostrata = (l: any) => !!l?.segnalazione && Array.isArray(l.segnalazione.mostraA) && l.segnalazione.mostraA.some((x: unknown) => norm(x) === nome);

  if (az === "carica") {
    const { data: rec, error } = await adm.from("record").select("id,data").eq("tipo", "lavoro").range(0, 9999);
    if (error) return out({ code: "db_error", message: error.message }, 500);
    const da = new Date(Date.now() - 8 * 864e5).toISOString();
    const da30 = new Date(Date.now() - 30 * 864e5).toISOString();
    /* convalidati: 3 giorni dalla convalida, oppure finché l'operatore non li toglie dal suo elenco */
    const da3 = new Date(Date.now() - 3 * 864e5).toISOString();
    const tolto = (l: any) => Array.isArray(l.nascostoDa) && l.nascostoDa.some((x: unknown) => norm(x) === nome);
    const chiusa = (l: any) => l.stato === "convalidato" || l.stato === "annullato";
    const lavori = (rec ?? []).map((r: any) => r.data).filter((l: any) => l && ((suo(l) &&
      (APERTI.includes(l.stato) || (["eseguito", "noneseguito"].includes(l.stato) && String(l.esec?.dichiaratoIl ?? "") >= da) ||
        (l.stato === "convalidato" && !tolto(l) && String(l.convalida?.il ?? l.esec?.dichiaratoIl ?? "") >= da3))) ||
      (l.segnalazione && norm(l.segnalazione.da) === nome && !(chiusa(l) && tolto(l)) && String(l.segnalazione.il ?? l.creatoIl ?? "") >= da30) ||
      (mostrata(l) && !(chiusa(l) && tolto(l)) && (l.stato === "segnalato" || String(l.segnalazione.il ?? l.creatoIl ?? "") >= da30))));
    const { data: imp } = await adm.from("impostazioni").select("chiave,valore").in("chiave", IMP);
    const ids = new Set<string>();
    lavori.filter((l: any) => suo(l) && APERTI.includes(l.stato)).forEach((l: any) => [l.rif?.vasche, l.attuale?.vasche].forEach((o: any) => Object.values(o ?? {}).forEach((x: any) => { if (x?.vino) ids.add(String(x.vino)); })));
    /* arrivo vino: i vini già esistenti delle partite in arrivo */
    lavori.filter((l: any) => suo(l) && APERTI.includes(l.stato)).forEach((l: any) => (l.arr?.partite ?? []).forEach((p: any) => { if (p?.vino) ids.add(String(p.vino)); }));
    let vini: any[] = [];
    if (ids.size) {
      const { data: vr } = await adm.from("record").select("data").eq("tipo", "vino").in("id", [...ids]);
      vini = (vr ?? []).map((r: any) => r.data).filter(Boolean).map((v: any) => ({ id: v.id, nome: v.nome, annata: v.annata, tipo: v.tipo, categoria: v.categoria, colore: v.colore, sigla: v.sigla }));
    }
    const S: Record<string, unknown> = {};
    (imp ?? []).forEach((r: any) => { S[r.chiave] = r.valore; });
    /* dei lavori già dichiarati e delle segnalazioni l'operatore riceve solo titolo e stato: niente dosi, prodotti, movimenti, istruzioni */
    const ridotto = (l: any) => ({ id: l.id, num: l.num, titolo: l.titolo || "", tipo: l.tipo, stato: l.stato, data: l.data || "", ora: l.ora || "", priorita: l.priorita,
      assegnato: l.assegnato || "", assegnati: Array.isArray(l.assegnati) ? l.assegnati : undefined, esterno: l.esterno || undefined, vasche: [...new Set([...(Array.isArray(l.vasche) ? l.vasche : []), ...(Array.isArray(l.mov) ? l.mov.flatMap((m: any) => [m?.da, m?.a]) : [])].filter((c: any) => typeof c === "string" && c && c !== "?"))], mov: [], prodotti: [], istruzioni: "", _v: 2, ridotto: true,
      creatoIl: l.creatoIl, modificatoIl: l.modificatoIl, segnalazione: l.segnalazione,
      esec: l.esec ? { dichiaratoIl: l.esec.dichiaratoIl, il: l.esec.il, da: l.esec.da } : undefined, convalida: l.convalida ? { il: l.convalida.il, ev: l.convalida.ev ? true : undefined } : undefined, storia: [] });
    const lavoriOut = lavori.map((l: any) => suo(l) && APERTI.includes(l.stato) ? pulito(l) : ridotto(l));
    return out({ nome: prof.nome, S, lavori: lavoriOut, vini });
  }


  /* segnalazione: l'operatore avvisa il responsabile di qualcosa da fare (non cambia la cantina) */
  if (az === "segnala") {
    const x = body.segnalazione ?? {};
    const testo = txt(x.testo, 1000).trim();
    if (!testo) return out({ code: "bad_request", message: "Scrivi cosa c'è da fare" }, 400);
    const vasche = (Array.isArray(x.vasche) ? x.vasche : []).slice(0, 200).map((c: unknown) => txt(c, 40)).filter(Boolean);
    const { data: rec, error } = await adm.from("record").select("id,data").eq("tipo", "lavoro").range(0, 9999);
    if (error) return out({ code: "db_error", message: error.message }, 500);
    const cid = String(x.id ?? "");
    const esiste = (rec ?? []).find((r: any) => r.id === cid);
    if (esiste && esiste.data?.segnalazione && norm(esiste.data.segnalazione.da) === nome) return out({ ok: true, lavoro: esiste.data }); /* già arrivata (invio ripetuto) */
    const id = /^[a-z0-9]{6,40}$/i.test(cid) && !esiste ? cid : crypto.randomUUID().replace(/-/g, "").slice(0, 16);
    const n = (rec ?? []).reduce((m: number, r: any) => Math.max(m, Number(String(r.data?.num ?? "").replace(/\D/g, "")) || 0), 0) + 1;
    const now = new Date().toISOString(), gia = !!x.giaFatto, urg = !!x.urgente;
    const l: any = { id, num: "L" + String(n).padStart(4, "0"), titolo: testo.split("\n")[0].slice(0, 80), tipo: "Operazione generica", data: "", ora: "",
      priorita: urg ? "alta" : "normale", assegnato: "", vasche, mov: [], prodotti: [], istruzioni: testo, _v: 2,
      segnalazione: { da: prof.nome, il: now, testo, locale: txt(x.locale, 60), urgente: urg, giaFatto: gia },
      stato: gia ? "eseguito" : "segnalato", creatoIl: now, modificatoIl: now,
      storia: [{ il: now, stato: "segnalato", nota: "Segnalato da " + prof.nome }] };
    if (gia) { l.esec = { il: now, da: prof.nome, note: "Fatto da chi l'ha segnalato", comePrevisto: true, diff: "", mov: null, prodotti: null, spunte: null, dichiaratoIl: now };
      l.storia.push({ il: now, stato: "eseguito", nota: "Fatto — dichiarato da " + prof.nome }); }
    const { error: ie } = await adm.from("record").insert({ tipo: "lavoro", id, data: l });
    if (ie) return out({ code: "db_error", message: ie.message }, 500);
    return out({ ok: true, lavoro: l });
  }

  /* l'operatore toglie dal suo elenco un lavoro già convalidato (solo per sé; il lavoro non cambia) */
  if (az === "nascondi") {
    const id = String(body.id ?? "");
    const { data: r, error } = await adm.from("record").select("data").eq("tipo", "lavoro").eq("id", id).maybeSingle();
    if (error) return out({ code: "db_error", message: error.message }, 500);
    const l: any = r?.data;
    /* lavori convalidati assegnati a lui, oppure segnalazioni (sue o mostrate a lui) già chiuse dal responsabile */
    const segn = !!l?.segnalazione && (norm(l.segnalazione.da) === nome || mostrata(l));
    if (!l || !(suo(l) || segn)) return out({ code: "not_found", message: "Lavoro non trovato o non assegnato a te" }, 404);
    if (!(l.stato === "convalidato" || (segn && l.stato === "annullato"))) return out({ code: "bad_request", message: "Si possono togliere solo i lavori e le segnalazioni già chiusi" }, 400);
    const ns = Array.isArray(l.nascostoDa) ? l.nascostoDa.slice(0, 50) : [];
    if (!ns.some((x: unknown) => norm(x) === nome)) ns.push(prof.nome);
    l.nascostoDa = ns;
    const { error: ue } = await adm.from("record").update({ data: l }).eq("tipo", "lavoro").eq("id", id);
    if (ue) return out({ code: "db_error", message: ue.message }, 500);
    return out({ ok: true });
  }

  /* l'operatore ha aperto un lavoro modificato dal responsabile: sparisce l'etichetta «Modificato» (solo per lui) */
  if (az === "visto") {
    const id = String(body.id ?? "");
    const { data: r, error } = await adm.from("record").select("data").eq("tipo", "lavoro").eq("id", id).maybeSingle();
    if (error) return out({ code: "db_error", message: error.message }, 500);
    const l: any = r?.data;
    if (!l || !suo(l)) return out({ code: "not_found", message: "Lavoro non trovato o non assegnato a te" }, 404);
    const vs = (Array.isArray(l.visto) ? l.visto : []).filter((x: any) => x && norm(x.n) !== nome).slice(0, 50);
    vs.push({ n: prof.nome, il: new Date().toISOString() });
    l.visto = vs;
    const { error: ue } = await adm.from("record").update({ data: l }).eq("tipo", "lavoro").eq("id", id);
    if (ue) return out({ code: "db_error", message: ue.message }, 500);
    return out({ ok: true, visto: vs });
  }

  /* inventario in corso: l'operatore salva i contenitori controllati (lo stato del lavoro non cambia) */
  if (az === "invsalva") {
    const id = String(body.id ?? "");
    const { data: r, error } = await adm.from("record").select("data").eq("tipo", "lavoro").eq("id", id).maybeSingle();
    if (error) return out({ code: "db_error", message: error.message }, 500);
    const l: any = r?.data;
    if (!l || !suo(l) || !l.inv) return out({ code: "not_found", message: "Lavoro non trovato o non assegnato a te" }, 404);
    if (!APERTI.includes(l.stato)) return out({ code: "conflict", message: "L'inventario è già stato segnato o modificato dal responsabile", lavoro: pulito(l) }, 409);
    l.invPr = invSan(body.inv);
    const { error: ue } = await adm.from("record").update({ data: l }).eq("tipo", "lavoro").eq("id", id);
    if (ue) return out({ code: "db_error", message: ue.message }, 500);
    return out({ ok: true });
  }
  if (az === "dichiara") {
    const id = String(body.id ?? ""), stato = String(body.stato ?? "");
    if (!id || !["eseguito", "noneseguito"].includes(stato)) return out({ code: "bad_request", message: "Richiesta non valida" }, 400);
    const { data: r, error } = await adm.from("record").select("data").eq("tipo", "lavoro").eq("id", id).maybeSingle();
    if (error) return out({ code: "db_error", message: error.message }, 500);
    const l: any = r?.data;
    if (!l || !suo(l)) return out({ code: "not_found", message: "Lavoro non trovato o non assegnato a te" }, 404);
    if (!APERTI.includes(l.stato)) return out({ code: "conflict", message: "Il lavoro è già stato segnato da un altro o modificato dal responsabile", lavoro: pulito(l) }, 409);
    const e = body.esec ?? {};
    const now = new Date().toISOString();
    const arr = (a: unknown, n: number) => Array.isArray(a) ? a.slice(0, n) : null;
    if (stato === "noneseguito" && !txt(e.note).trim()) return out({ code: "bad_request", message: "Manca il motivo" }, 400);
    l.esec = {
      il: /^\d{4}-\d\d-\d\dT/.test(String(e.il ?? "")) ? String(e.il) : now,
      da: prof.nome, note: txt(e.note), diff: txt(e.diff),
      comePrevisto: stato === "eseguito" ? e.comePrevisto !== false : null,
      mov: arr(e.mov, 200)?.map((m: any) => ({ a: txt(m?.a, 40), L: typeof m?.L === "number" && isFinite(m.L) ? m.L : null })) ?? null,
      prodotti: arr(e.prodotti, 100)?.map((x: any) => txt(x, 200)) ?? null,
      spunte: arr(e.spunte, 100)?.map((x: any) => !!x) ?? null,
      imb: e.imb && typeof e.imb === "object" ? { pz: Number.isFinite(e.imb.pz) ? Math.floor(e.imb.pz) : null, L: Number.isFinite(e.imb.L) ? e.imb.L : null, vuota: e.imb.vuota === true ? true : undefined, lotto: txt(e.imb.lotto, 40).trim() || undefined } : null,
      /* imbottigliamento da più vasche: una dichiarazione per riga */
      imbs: Array.isArray(e.imbs) ? e.imbs.slice(0, 30).map((x: any) => ({ fatto: x?.fatto !== false, pz: Number.isFinite(x?.pz) ? Math.floor(x.pz) : null, L: Number.isFinite(x?.L) ? x.L : null, vuota: x?.vuota === true ? true : undefined, lotto: txt(x?.lotto, 40).trim() || undefined, nota: txt(x?.nota, 500).trim() || undefined })) : undefined,
      colmL: typeof e.colmL === "number" && isFinite(e.colmL) && e.colmL > 0 ? e.colmL : null,
      inv: l.inv && e.inv ? invSan(e.inv) : undefined,
      dichiaratoIl: now,
    };
    if (l.esec.inv) l.invPr = l.esec.inv;
    l.stato = stato; l.modificatoIl = now;
    (l.storia = Array.isArray(l.storia) ? l.storia : []).push({ il: now, stato, nota: txt(body.nota, 300) || (stato === "eseguito" ? "Fatto" : "Non fatto") + " — dichiarato da " + prof.nome });
    const { error: ue } = await adm.from("record").update({ data: l }).eq("tipo", "lavoro").eq("id", id);
    if (ue) return out({ code: "db_error", message: ue.message }, 500);
    return out({ ok: true, lavoro: pulito(l) });
  }
  return out({ code: "bad_request", message: "Azione sconosciuta" }, 400);
});
