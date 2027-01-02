// EURÉKA ! le service d'envoi. Pour les notifications, il ne connaît que des adresses, jamais de nom ni de progression.
// Il porte aussi la page des testeurs (/testeurs) et garde leurs retours, lus par romain seul (/reponses).
import { DurableObject } from 'cloudflare:workers';
import { QUESTIONS } from './questions.js';
import TESTEURS from './testeurs.html';
import REPONSES from './reponses.html';
const HOTES = [/^web\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^[\w-]+\.notify\.windows\.com$/];
const PLACES = 50;
// Empreinte de la clé de lecture des retours ; la clé elle-même n'est pas ici, car le dépôt est public
const LECTEUR = 'db5f16786c728f2de4ae8b33f79ad993096222afa400c3391c49538cbd0452da';
const CHAMPS = { prenom: 40, plu: 2000, ennuye: 2000, modif: 2000, reco: 2000, sujets: 2000 }, RETOURS = 200;
const enc = new TextEncoder();
const b64 = u => btoa(String.fromCharCode(...new Uint8Array(u))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const oct = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const colle = (...l) => { const r = new Uint8Array(l.reduce((a, x) => a + x.length, 0)); let i = 0; for (const x of l) { r.set(x, i); i += x.length } return r };
const paris = (d = new Date()) => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(x => [x.type, x.value])); return { jour: `${p.year}-${p.month}-${p.day}`, h: +p.hour } };

// Chiffrement du message pour l'appareil (RFC 8291, aes128gcm)
const hkdf = async (sel, cle, info, n) => new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: sel, info }, await crypto.subtle.importKey('raw', cle, 'HKDF', false, ['deriveBits']), n * 8));
const chiffre = async (texte, keys) => {
  const leur = oct(keys.p256dh), k = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']), mien = new Uint8Array(await crypto.subtle.exportKey('raw', k.publicKey));
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', leur, { name: 'ECDH', namedCurve: 'P-256' }, false, []) }, k.privateKey, 256));
  const sel = crypto.getRandomValues(new Uint8Array(16)), ikm = await hkdf(oct(keys.auth), secret, colle(enc.encode('WebPush: info\0'), leur, mien), 32);
  const cek = await hkdf(sel, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16), nonce = await hkdf(sel, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']), colle(enc.encode(texte), new Uint8Array([2]))));
  return colle(sel, new Uint8Array([0, 0, 16, 0, 65]), mien, c);
};
// Le texte envoyé doit être bon tel quel : l'iPhone peut l'afficher sans passer par l'appli.
// « seul » : il est toujours affiché tel quel. Sinon (18 h), l'appli peut le remplacer par le titre de la leçon.
const texte = (quoi, jour) => {
  if (quoi === 'bienvenue') return { title: 'C\'est bon, les notifications marchent.', u: '' };
  const n = Date.parse(jour + 'T00:00Z') / 864e5;
  if (quoi === 'matin') { const [i, q] = QUESTIONS[n % QUESTIONS.length]; return { title: q, u: '?n=q&i=' + i, seul: true } }
  if (new Date(n * 864e5).getUTCDay() === 0) return { title: 'Ton bilan de la semaine est prêt.', u: '?n=bilan' };
  return { title: 'C\'est l\'heure de ta leçon du jour.', body: 'Quelques minutes, et ta frise grandit.', u: '?n=jour' };
};

// Un seul carnet pour tout le service : la clé d'envoi, les abonnements, ce qui est déjà parti
export class Carnet extends DurableObject {
  async cle() {
    return this.ctx.blockConcurrencyWhile(async () => {
      let k = await this.ctx.storage.get('cle');
      if (!k) { const g = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']); k = { pub: b64(await crypto.subtle.exportKey('raw', g.publicKey)), jwk: await crypto.subtle.exportKey('jwk', g.privateKey) }; await this.ctx.storage.put('cle', k) }
      return k;
    });
  }
  async publique() { return (await this.cle()).pub }
  async envoie(a, quoi, jour) {
    const k = await this.cle(), t = enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })), c = enc.encode(JSON.stringify({ aud: new URL(a.endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: this.env.SITE }));
    const j = `${b64(t)}.${b64(c)}`, s = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, await crypto.subtle.importKey('jwk', k.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']), enc.encode(j));
    const { title, body, u, seul } = texte(quoi, jour);
    try {
      const r = await fetch(a.endpoint, { method: 'POST', redirect: 'manual', headers: { Authorization: `vapid t=${j}.${b64(s)}, k=${k.pub}`, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '21600', Urgency: 'high' }, body: await chiffre(JSON.stringify({ web_push: 8030, mutable: !seul, notification: { title, body, lang: 'fr', tag: quoi, navigate: this.env.SITE + u } }), a.keys) });
      await r.body?.cancel(); return r.status;
    } catch { return 0 }
  }
  async abonne(a, accueil) {
    const id = 'a:' + b64(await crypto.subtle.digest('SHA-256', enc.encode(a.endpoint))), deja = await this.ctx.storage.get(id);
    if (!deja && (await this.ctx.storage.list({ prefix: 'a:' })).size >= PLACES) return { erreur: 'complet' };
    await this.ctx.storage.put(id, { ...deja, endpoint: a.endpoint, keys: a.keys });
    if (!accueil) return { ok: true };
    const s = await this.envoie(a, 'bienvenue'); if (s === 404 || s === 410) await this.ctx.storage.delete(id);
    return { ok: s >= 200 && s < 300, statut: s };
  }
  async desabonne(e) { await this.ctx.storage.delete('a:' + b64(await crypto.subtle.digest('SHA-256', enc.encode(e)))); return { ok: true } }
  async tournee(quoi, jour) {
    const l = [...await this.ctx.storage.list({ prefix: 'a:' })].filter(([, a]) => a[quoi] !== jour), b = { jour, recus: 0, partis: 0, rates: 0, a: new Date().toISOString(), ...(await this.ctx.storage.get('b:' + quoi)) };
    if (b.jour !== jour) Object.assign(b, { jour, recus: 0, partis: 0, rates: 0 }); b.a = new Date().toISOString();
    await Promise.all(l.map(async ([id, a]) => {
      const s = await this.envoie(a, quoi, jour);
      if (s >= 200 && s < 300) { b.recus++; await this.ctx.storage.put(id, { ...a, [quoi]: jour }) }
      else if (s === 404 || s === 410) { b.partis++; await this.ctx.storage.delete(id) }
      else { b.rates++; console.log('refus', s) }
    }));
    await this.ctx.storage.put('b:' + quoi, b); return b;
  }
  async retour(id, r) {
    const k = 'r:' + id;
    if (!await this.ctx.storage.get(k) && (await this.ctx.storage.list({ prefix: 'r:' })).size >= RETOURS) return { erreur: 'complet' };
    await this.ctx.storage.put(k, { ...r, le: new Date().toISOString() }); return { ok: true };
  }
  async retours() { return [...await this.ctx.storage.list({ prefix: 'r:' })].map(([k, r]) => ({ id: k.slice(2), ...r })).sort((a, b) => a.le < b.le ? 1 : -1) }
  async oublie(id) { return { ok: await this.ctx.storage.delete('r:' + id) } }
  async etat() { return { appareils: (await this.ctx.storage.list({ prefix: 'a:' })).size, matin: await this.ctx.storage.get('b:matin') ?? null, jour: await this.ctx.storage.get('b:jour') ?? null } }
}
const valide = a => { try { const u = new URL(a.endpoint); return u.protocol === 'https:' && !u.port && a.endpoint.length < 1000 && HOTES.some(h => h.test(u.hostname)) && oct(a.keys.p256dh).length === 65 && oct(a.keys.auth).length === 16 } catch { return false } };
const lecteur = async q => [...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode((q.headers.get('authorization') || '').replace(/^Bearer /, ''))))].map(x => x.toString(16).padStart(2, '0')).join('') === LECTEUR;
const page = t => new Response(t, { headers: { 'content-type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" } });
// Les retours des testeurs : tout le monde peut en écrire un, seul romain peut les lire ou en supprimer
const retours = async (q, c) => {
  const u = new URL(q.url), dit = (x, s = 200) => Response.json(x, { status: s, headers: { 'Cache-Control': 'no-store' } });
  if (q.method === 'POST') {
    if (q.headers.get('Origin') !== u.origin) return dit({ erreur: 'origine' }, 403);
    let d; try { const t = await q.text(); if (t.length > 40000) throw 0; d = JSON.parse(t) } catch { return dit({ erreur: 'illisible' }, 400) }
    const r = Object.fromEntries(Object.entries(CHAMPS).map(([k, n]) => [k, String(d?.[k] ?? '').trim().slice(0, n)]));
    if (!/^[0-9a-f]{32}$/.test(d?.id) || !r.prenom || !Object.keys(CHAMPS).some(k => k !== 'prenom' && r[k])) return dit({ erreur: 'incomplet' }, 400);
    const j = await c.retour(d.id, r); return dit(j, j.ok ? 200 : 503);
  }
  if (!await lecteur(q)) return dit({ erreur: 'clé' }, 403);
  if (q.method === 'GET') return dit({ retours: await c.retours() });
  if (q.method === 'DELETE') return dit(await c.oublie(u.searchParams.get('id')));
  return dit({ erreur: 'inconnu' }, 404);
};
export default {
  async fetch(q, env) {
    const c = env.CARNET.get(env.CARNET.idFromName('eureka')), o = new URL(env.SITE).origin, h = { 'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Max-Age': '86400', 'Cache-Control': 'no-store', Vary: 'Origin' }, dit = (x, s = 200) => Response.json(x, { status: s, headers: h }), p = new URL(q.url).pathname;
    if (q.method === 'GET' && p === '/testeurs') return page(TESTEURS);
    if (q.method === 'GET' && p === '/reponses') return page(REPONSES);
    if (p === '/retours') return retours(q, c);
    if (q.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    if (q.method === 'GET' && p === '/cle') return dit({ cle: await c.publique() });
    if (q.method === 'GET' && (p === '/' || p === '/etat')) return dit(await c.etat());
    if (q.method === 'POST' && (p === '/abonne' || p === '/desabonne')) {
      if (q.headers.get('Origin') !== o) return dit({ erreur: 'origine' }, 403);
      let d; try { const t = await q.text(); if (t.length > 3000) throw 0; d = JSON.parse(t) } catch { return dit({ erreur: 'illisible' }, 400) }
      if (p === '/desabonne') return dit(await c.desabonne(String(d.endpoint)));
      if (!valide(d)) return dit({ erreur: 'abonnement' }, 400);
      return dit(await c.abonne({ endpoint: d.endpoint, keys: { p256dh: d.keys.p256dh, auth: d.keys.auth } }, !!d.accueil));
    }
    return dit({ erreur: 'inconnu' }, 404);
  },
  async scheduled(e, env) {
    const { jour, h } = paris(new Date(e.scheduledTime)), quoi = h === 9 ? 'matin' : h === 18 ? 'jour' : '';
    if (quoi) console.log(quoi, JSON.stringify(await env.CARNET.get(env.CARNET.idFromName('eureka')).tournee(quoi, jour)));
  },
};
