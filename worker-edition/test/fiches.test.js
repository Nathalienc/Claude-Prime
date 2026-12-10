// Tests des fiches (formulaire + stockage R2), sans bibliothèque.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { viderCacheCles } from "../src/access.js";

const EQUIPE = "equipe-test.cloudflareaccess.com";
const AUD = "aud-de-test";
const EMAIL = "nathalie@example.com";
const BASE = "https://claude-prime-edition.example.workers.dev";

const algo = { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" };
const cles = await crypto.subtle.generateKey(algo, true, ["sign", "verify"]);
const jwk = { ...(await crypto.subtle.exportKey("jwk", cles.publicKey)), kid: "k1" };
const b64 = (o) => Buffer.from(o).toString("base64url");
const enc = (o) => b64(new TextEncoder().encode(JSON.stringify(o)));
async function jeton() {
  const now = Math.floor(Date.now() / 1000);
  const t = enc({ alg: "RS256", kid: "k1" });
  const c = enc({ aud: [AUD], iss: `https://${EQUIPE}`, email: EMAIL, iat: now, exp: now + 600 });
  const s = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", cles.privateKey, new TextEncoder().encode(`${t}.${c}`));
  return `${t}.${c}.${b64(new Uint8Array(s))}`;
}

// Faux R2 : même comportement que l'API utile ici (put/head, onlyIf).
function fauxR2({ echoue = false } = {}) {
  const objets = new Map();
  let n = 0;
  return {
    objets,
    async put(cle, corps, opts = {}) {
      if (echoue) return null;
      if (opts.onlyIf?.etagDoesNotMatch === "*" && objets.has(cle)) return null;
      const o = { key: cle, etag: `e${++n}`, corps, httpMetadata: opts.httpMetadata, customMetadata: opts.customMetadata };
      objets.set(cle, o);
      return { key: cle, etag: o.etag };
    },
    async head(cle) { const o = objets.get(cle); return o ? { key: cle, etag: o.etag } : null; },
  };
}

let env;
beforeEach(() => {
  viderCacheCles();
  env = { ACCESS_TEAM_DOMAIN: EQUIPE, ACCESS_AUD: AUD, FICHES: fauxR2(), CONTENUS: { list: async () => ({ keys: [], list_complete: true }) } };
  globalThis.fetch = async () => new Response(JSON.stringify({ keys: [jwk] }));
});

const envoyerJson = async (donnees, entetes = {}) =>
  worker.fetch(new Request(`${BASE}/edition/fiches`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", Origin: BASE, "Cf-Access-Jwt-Assertion": await jeton(), ...entetes },
    body: JSON.stringify(donnees),
  }), env);

const FICHE = { titre: "Horaires de Noël", information: "Fermé le 25 décembre.", commentaire: "À retirer en janvier." };

test("formulaire /edition/fiche : protégé, puis accessible (labels, aides, statut)", async () => {
  assert.equal((await worker.fetch(new Request(`${BASE}/edition/fiche`), env)).status, 401);
  const r = await worker.fetch(new Request(`${BASE}/edition/fiche`, { headers: { "Cf-Access-Jwt-Assertion": await jeton() } }), env);
  assert.equal(r.status, 200);
  const page = await r.text();
  for (const id of ["titre", "information", "commentaire"]) {
    assert.match(page, new RegExp(`<label for="${id}">`), `label pour ${id}`);
    assert.match(page, new RegExp(`id="${id}"[^>]*aria-describedby="${id}-aide`), `aide reliée à ${id}`);
  }
  assert.match(page, /lang="fr"/);
  assert.match(page, /role="status" aria-live="polite"/);
  assert.ok(!page.includes(EMAIL));
});

test("envoi sans jeton → 401, rien dans le bucket", async () => {
  const r = await worker.fetch(new Request(`${BASE}/edition/fiches`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(FICHE) }), env);
  assert.equal(r.status, 401);
  assert.equal(env.FICHES.objets.size, 0);
});

test("bon envoi → 201 après stockage ; objet JSON privé retrouvé dans le bucket", async () => {
  const r = await envoyerJson(FICHE);
  assert.equal(r.status, 201);
  const d = await r.json();
  assert.equal(d.ok, true);
  assert.ok(!JSON.stringify(d).includes(EMAIL), "pas d'e-mail dans la réponse");
  const objet = env.FICHES.objets.get(`fiches/${d.id}.json`);
  assert.ok(objet, "objet présent dans le bucket");
  assert.equal(objet.httpMetadata.contentType, "application/json; charset=utf-8");
  const stocke = JSON.parse(objet.corps);
  assert.equal(stocke.titre, FICHE.titre);
  assert.equal(stocke.information, FICHE.information);
  assert.equal(stocke.commentaire, FICHE.commentaire);
  assert.equal(stocke.enregistrePar, EMAIL);
  assert.equal(stocke.enregistreLe, d.enregistreLe);
});

test("stockage qui échoue → pas de « ok » ni d'« enregistré »", async () => {
  env.FICHES = fauxR2({ echoue: true });
  const r = await envoyerJson(FICHE);
  assert.equal(r.status, 502);
  const d = await r.json();
  assert.notEqual(d.ok, true);
  assert.ok(!JSON.stringify(d).toLowerCase().includes("enregistrée le"));
});

test("champs obligatoires et longueurs vérifiés côté Worker", async () => {
  let r = await envoyerJson({ titre: "  ", information: "", commentaire: "" });
  assert.equal(r.status, 422);
  let d = await r.json();
  assert.ok(d.erreurs.titre && d.erreurs.information && !d.erreurs.commentaire);
  r = await envoyerJson({ ...FICHE, titre: "x".repeat(121) });
  assert.equal(r.status, 422);
  d = await r.json();
  assert.match(d.erreurs.titre, /120/);
  assert.equal(env.FICHES.objets.size, 0);
});

test("envoi sans JavaScript (formulaire classique) → page « Fiche enregistrée »", async () => {
  const r = await worker.fetch(new Request(`${BASE}/edition/fiches`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: BASE, "Cf-Access-Jwt-Assertion": await jeton() },
    body: new URLSearchParams(FICHE).toString(),
  }), env);
  assert.equal(r.status, 201);
  assert.match(await r.text(), /Fiche enregistrée le/);
  assert.equal(env.FICHES.objets.size, 1);
});

test("erreur sans JavaScript → résumé d'erreurs, champ marqué invalide, saisie conservée", async () => {
  const r = await worker.fetch(new Request(`${BASE}/edition/fiches`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: BASE, "Cf-Access-Jwt-Assertion": await jeton() },
    body: new URLSearchParams({ titre: "", information: "<b>texte</b>" }).toString(),
  }), env);
  assert.equal(r.status, 422);
  const page = await r.text();
  assert.match(page, /role="alert"/);
  assert.match(page, /id="titre"[^>]*aria-invalid="true"/);
  assert.match(page, /&lt;b&gt;texte&lt;\/b&gt;/, "saisie conservée et échappée");
});

test("envoi depuis un autre site → 403", async () => {
  const r = await envoyerJson(FICHE, { Origin: "https://site-pirate.example" });
  assert.equal(r.status, 403);
  assert.equal(env.FICHES.objets.size, 0);
});

test("bucket non relié → 503", async () => {
  delete env.FICHES;
  assert.equal((await envoyerJson(FICHE)).status, 503);
});
