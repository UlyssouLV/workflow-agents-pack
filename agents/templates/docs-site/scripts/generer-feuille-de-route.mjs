/**
 * Extrait les prochaines versions de docs/dev/feuille-de-route/feuille-de-route-dev.md
 * → JSON accueil + pages docs/feuille-de-route/<slug>.md
 *
 * Avec le rôle `livrables` (agents/roles.yml), le numéro de la feuille est un
 * numéro de développement et la Release prendra un numéro produit calculé à
 * Finalise : une version à venir est alors présentée et adressée par son titre,
 * sans numéro. Sans ce rôle : par son numéro (`vX.Y.Z`).
 *
 * Déblocages : chaque version porte une ligne **État.** (Ouvrable, ou Bloquée
 * avec ce qui reste) et une rubrique **Bloquée par.**, recalculées dans la
 * feuille par scripts/avancement-feuille-de-route.mjs (vérifié sur chaque PR).
 * Ce script les lit telles quelles ; sans numéro, les numéros cités y sont
 * remplacés par le titre de la version.
 *
 * Versions nommées (`## Ensuite : <Titre>` et ligne **Nom.** `` `<nom>` ``) :
 * présentées par leur titre, adressées par leur nom ; les noms cités en gras
 * (État, Bloquée par, Hors périmètre) deviennent des liens comme les numéros.
 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {escapeMdx, escapeYaml} from './echappement.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const SOURCE = path.join(
  REPO_ROOT,
  'docs/dev/feuille-de-route/feuille-de-route-dev.md',
);
const OUT_JSON = path.join(__dirname, '../src/data/feuille-de-route.json');
const OUT_DIR = path.join(REPO_ROOT, 'docs/feuille-de-route');
const ROLES = path.join(REPO_ROOT, 'agents/roles.yml');

function sansNumero() {
  try {
    return /^\s+livrables:\s*$/m.test(fs.readFileSync(ROLES, 'utf8'));
  } catch {
    return false;
  }
}

function slugDuTitre(titre) {
  return titre
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function extraireObjectif(bloc) {
  const m = bloc.match(
    /\*\*Objectif\.\*\*\s*([\s\S]*?)(?=\n\*\*[A-ZÉÈÀÂÊÎÔÛ]|\n## |\n### |$)/,
  );
  if (!m) {
    const premier = bloc.trim().split(/\n\n/)[0];
    return (premier || '').replace(/\s+/g, ' ').trim();
  }
  return m[1].replace(/\s+/g, ' ').trim();
}

function nettoyerTexte(texte) {
  return texte
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function tronquer(texte, max = 180) {
  const propre = nettoyerTexte(texte);
  if (propre.length <= max) {
    return propre;
  }
  const coupe = propre.slice(0, max);
  const dernier = coupe.lastIndexOf(' ');
  return `${coupe.slice(0, dernier > 80 ? dernier : max).trim()}…`;
}

/** Titres des versions livrées, par numéro (puces `- **X.Y.Z** — titre : …`). */
function titresLivres(markdown) {
  const titres = new Map();
  for (const m of markdown.matchAll(/^- \*\*(\d+\.\d+\.\d+)\*\* — ([^:\n]+)/gm)) {
    titres.set(m[1], m[2].trim());
  }
  return titres;
}

function lireEtat(corps) {
  const m = corps.match(/^\*\*État\.\*\*\s*(.+)$/m);
  if (!m) {
    return {etat: null, attend: []};
  }
  const ouvrable = /^Ouvrable/.test(m[1]);
  const attend = ouvrable
    ? []
    : [...m[1].matchAll(/\*\*([^*]+)\*\*/g)].map((x) => x[1]);
  return {etat: ouvrable ? 'ouvrable' : 'bloquee', attend};
}

function parserEnsuite(markdown, parTitre) {
  const re = /^## (Prochaine|Ensuite) : (?:(\d+\.\d+(?:\.\d+)?)\s*[—–\-]\s*)?(.+)$/gm;
  const indices = [];
  let match;
  while ((match = re.exec(markdown)) !== null) {
    indices.push({
      prochaine: match[1] === 'Prochaine',
      version: match[2],
      titre: match[3].trim(),
      start: match.index,
      headerEnd: match.index + match[0].length,
    });
  }
  const versions = [];
  for (let i = 0; i < indices.length; i++) {
    const courant = indices[i];
    const plusTard = markdown.search(/^## Plus tard/m);
    const fin =
      i + 1 < indices.length
        ? indices[i + 1].start
        : plusTard > courant.start
          ? plusTard
          : markdown.length;
    const corps = markdown.slice(courant.headerEnd, fin).trim();
    const nom = corps.match(/^\*\*Nom\.\*\*\s*`([a-z0-9-]+)`/m)?.[1] ?? null;
    const numerotee = Boolean(courant.version) && !nom;
    const slug = nom ?? (parTitre || !numerotee ? slugDuTitre(courant.titre) : `v${courant.version}`);
    versions.push({
      numero: nom ?? courant.version,
      parTitre: parTitre || !numerotee,
      prochaine: courant.prochaine,
      version: parTitre || !numerotee ? null : courant.version,
      titre: courant.titre,
      resume: tronquer(extraireObjectif(corps)),
      corps,
      ...lireEtat(corps),
      slug,
      href: `/docs/feuille-de-route/${slug}`,
    });
  }

  // Les numéros cités (État, Bloquée par, Hors périmètre) deviennent des liens.
  const aVenir = new Map(versions.map((v) => [v.numero, v]));
  const livres = titresLivres(markdown);
  const citer = (numero) => {
    const cible = aVenir.get(numero);
    if (cible) {
      return `[${cible.parTitre ? cible.titre : numero}](./${cible.slug}.md)`;
    }
    const titre = livres.get(numero);
    return parTitre && titre ? `**${titre}** (livrée)` : `**${numero}**`;
  };
  for (const v of versions) {
    v.corps = v.corps.replace(/\*\*([^*]+)\*\*/g, (tout, n) =>
      aVenir.has(n) || /^\d+\.\d+\.\d+$/.test(n) ? citer(n) : tout,
    );
    v.attend = v.attend
      .map((n) => aVenir.get(n))
      .filter(Boolean)
      .map((b) => ({titre: b.parTitre ? b.titre : `${b.numero} — ${b.titre}`, href: b.href}));
  }
  return versions;
}

function parserPlusTard(markdown) {
  const debut = markdown.search(/^## Plus tard/m);
  if (debut < 0) {
    return [];
  }
  const suite = markdown.slice(debut);
  const fin = suite.search(/\n## [^P]/);
  const bloc = fin > 0 ? suite.slice(0, fin) : suite;
  return [...bloc.matchAll(/^### (.+)$/gm)]
    .map((m) => m[1].trim())
    .filter((titre) => !/^Bug\s*[—–\-]/.test(titre));
}

function resetOutDir() {
  fs.mkdirSync(OUT_DIR, {recursive: true});
  for (const name of fs.readdirSync(OUT_DIR)) {
    if (name === '.gitkeep' || name === 'README.md') {
      continue;
    }
    fs.rmSync(path.join(OUT_DIR, name), {force: true});
  }
}

function ecrirePages(versions) {
  resetOutDir();
  versions.forEach((v, index) => {
    const content = `---
sidebar_label: ${escapeYaml(v.version || v.titre)}
sidebar_position: ${index + 1}
---

# ${v.version ? `${v.version} — ` : ''}${v.titre}

> Extrait de la feuille de route.

${escapeMdx(v.corps)}
`;
    fs.writeFileSync(path.join(OUT_DIR, `${v.slug}.md`), content, 'utf8');
  });
}

function main() {
  fs.mkdirSync(path.dirname(OUT_JSON), {recursive: true});
  if (!fs.existsSync(SOURCE)) {
    console.warn('[feuille-de-route] fichier introuvable:', SOURCE);
    fs.writeFileSync(
      OUT_JSON,
      `${JSON.stringify({versions: [], plusTard: []}, null, 2)}\n`,
    );
    return;
  }
  const markdown = fs.readFileSync(SOURCE, 'utf8');
  const versions = parserEnsuite(markdown, sansNumero());
  ecrirePages(versions);
  const payload = {
    versions: versions.map(
      ({version, titre, resume, href, slug, etat, attend, prochaine}) => ({
        version,
        titre,
        resume,
        href,
        slug,
        etat,
        attend,
        prochaine,
      }),
    ),
    plusTard: parserPlusTard(markdown).slice(0, 6),
  };
  fs.writeFileSync(OUT_JSON, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  console.log(
    `[feuille-de-route] ${versions.length} version(s) → JSON + docs/feuille-de-route/`,
  );
}

main();
