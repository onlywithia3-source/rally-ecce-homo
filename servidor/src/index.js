// Clasificación mundial del Rally Ecce Homo. Guarda, por jugador y coche, solo su mejor tiempo.
// De cada jugador solo hay un apodo y una clave al azar (guardada cifrada): ni correo, ni dirección IP.
const COCHES = ["rally", "evo", "gt3"], MIN = 45000, TRAMO = 5000, MAX = 1800000;
const res = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const hash = async s => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("rally:" + s)))].map(b => b.toString(16).padStart(2, "0")).join("");
export const limpia = s => typeof s === "string" ? s.normalize("NFC").replace(/[^\p{L}\p{N} ._-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 16) : "";
const clave = r => { const c = r.headers.get("x-jugador") || ""; return /^[0-9a-f]{32}$/.test(c) ? c : ""; };
const ent = (v, a, b) => Number.isInteger(v) && v >= a && v <= b;
let lista = false;
async function prepara(db) {
  if (lista) return;
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS tiempos (jugador TEXT NOT NULL, coche TEXT NOT NULL, nombre TEXT NOT NULL, t INTEGER NOT NULL, pena INTEGER NOT NULL, punta INTEGER NOT NULL, par TEXT NOT NULL, version TEXT NOT NULL, fecha TEXT NOT NULL, PRIMARY KEY (jugador, coche)) WITHOUT ROWID"),
    db.prepare("CREATE INDEX IF NOT EXISTS por_tiempo ON tiempos (coche, t)")]);
  lista = true;
}
async function tabla(db, coche, yo) {
  const [a, b, c] = await db.batch([
    db.prepare("SELECT jugador, nombre, t, pena, punta, fecha FROM tiempos WHERE coche = ? ORDER BY t, fecha LIMIT 10").bind(coche),
    db.prepare("SELECT COUNT(*) AS n FROM tiempos WHERE coche = ?").bind(coche),
    db.prepare("SELECT t, (SELECT COUNT(*) FROM tiempos q WHERE q.coche = y.coche AND (q.t < y.t OR (q.t = y.t AND q.fecha < y.fecha))) + 1 AS puesto FROM tiempos y WHERE coche = ? AND jugador = ?").bind(coche, yo)]);
  return { tabla: a.results.map(({ jugador, ...f }) => ({ ...f, yo: jugador === yo })), total: b.results[0].n, puesto: c.results[0]?.puesto ?? 0, mio: c.results[0]?.t ?? 0 };
}
export default {
  async fetch(r, env) {
    try {
      const u = new URL(r.url);
      if (u.pathname === "/") return res({ juego: "Rally Ecce Homo", ok: true });
      if (env.FRENO && !(await env.FRENO.limit({ key: r.headers.get("cf-connecting-ip") || "x" })).success) return res({ error: "Demasiadas peticiones" }, 429);
      const c = clave(r), yo = c ? await hash(c) : "";
      if (u.pathname === "/v1/tabla" && r.method === "GET") {
        const coche = u.searchParams.get("coche"); if (!COCHES.includes(coche)) return res({ error: "Coche desconocido" }, 400);
        await prepara(env.DB); return res(await tabla(env.DB, coche, yo));
      }
      if (u.pathname === "/v1/tiempo" && r.method === "POST") {
        const tx = await r.text(); if (tx.length > 1000) return res({ error: "Demasiado largo" }, 413);
        let d; try { d = JSON.parse(tx); } catch { return res({ error: "Datos mal escritos" }, 400); }
        const n = limpia(d?.nombre), p = d?.par;
        if (!yo || n.length < 2 || !COCHES.includes(d.coche)) return res({ error: "Faltan datos" }, 400);
        const bien = ent(d.t, MIN, MAX) && ent(d.pena, 0, d.t - MIN) && ent(d.punta, 80, 330) && Array.isArray(p) && p.length === 3 && p.every((v, i) => ent(v, TRAMO + (i ? p[i - 1] : 0), d.t - TRAMO * (3 - i)));
        if (!bien) return res({ error: "Ese tiempo no es posible" }, 422);
        await prepara(env.DB);
        await env.DB.batch([
          env.DB.prepare("INSERT INTO tiempos (jugador, coche, nombre, t, pena, punta, par, version, fecha) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT (jugador, coche) DO UPDATE SET t = excluded.t, pena = excluded.pena, punta = excluded.punta, par = excluded.par, version = excluded.version, fecha = excluded.fecha WHERE excluded.t < tiempos.t")
            .bind(yo, d.coche, n, d.t, d.pena, d.punta, JSON.stringify(p), String(d.version ?? "").slice(0, 12), new Date().toISOString()),
          env.DB.prepare("UPDATE tiempos SET nombre = ? WHERE jugador = ? AND nombre <> ?").bind(n, yo, n)]);
        return res(await tabla(env.DB, d.coche, yo));
      }
      return res({ error: "No existe" }, 404);
    } catch (e) { console.error(e); return res({ error: "Fallo del servidor" }, 500); }
  }
};
