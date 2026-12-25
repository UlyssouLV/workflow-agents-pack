/**
 * Message du squash d'une PR, sans marqueur qui coupe la CI (skill /mpr).
 *
 * GitHub recopie dans le squash le message de chaque commit de la PR. Un
 * marqueur comme « skip ci » entre crochets y coupe tous les workflows du push
 * sur la base, même au milieu d'une phrase qui l'interdit (vu dans un projet :
 * ni CI ni publication du site). Le corps garde la forme de GitHub, une puce par
 * commit hors fusions ; chaque marqueur y perd ses crochets.
 *
 * Usage : node agents/scripts/message-de-squash.mjs <pr> <fichier du corps>
 * Écrit le corps dans le fichier et le sujet, « <titre de la PR> (#<pr>) »,
 * sur stdout. HEAD doit être celui de la PR. Sortie : 0 écrit ; 2 erreur.
 */
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ENTRE_CROCHETS = /\[\s*(skip ci|ci skip|no ci|skip actions|actions skip)\s*\]/gi;
const LIGNE_FINALE = /\bskip-checks\s*:\s*true\b/gi;

/** Le texte, chaque marqueur rendu sans effet mais encore lisible. */
export function neutraliser(texte) {
  return texte.replace(ENTRE_CROCHETS, '« $1 »').replace(LIGNE_FINALE, 'skip-checks (true)');
}

/** Corps du squash : messages complets des commits, du plus ancien au plus récent. */
export function corpsDuSquash(messages) {
  const propres = messages.map((m) => m.replace(/\r/g, '').trim()).filter(Boolean);
  if (propres.length === 1) return `${neutraliser(propres[0].split('\n').slice(1).join('\n').trim())}\n`;
  return `${neutraliser(propres.map((m) => `* ${m}`).join('\n\n'))}\n`;
}

const lancer = (cmd, args) => execFileSync(cmd, args, {encoding: 'utf8', maxBuffer: 64 * 1024 * 1024});

function principal() {
  const [pr, fichier] = process.argv.slice(2);
  if (!/^\d+$/.test(pr ?? '') || !fichier) throw new Error('usage : node agents/scripts/message-de-squash.mjs <pr> <fichier du corps>');
  const {title, headRefOid, baseRefName} = JSON.parse(lancer('gh', ['pr', 'view', pr, '--json', 'title,headRefOid,baseRefName']));
  const head = lancer('git', ['rev-parse', 'HEAD']).trim();
  if (head !== headRefOid) throw new Error(`HEAD (${head}) n’est pas celui de la PR #${pr} (${headRefOid})`);
  const messages = lancer('git', ['log', '--reverse', '--no-merges', '--format=%B%x00', `origin/${baseRefName}..HEAD`]).split('\0');
  if (!messages.some((m) => m.trim())) throw new Error(`aucun commit entre origin/${baseRefName} et HEAD`);
  fs.writeFileSync(fichier, corpsDuSquash(messages), 'utf8');
  console.log(neutraliser(`${title} (#${pr})`));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    principal();
  } catch (e) {
    console.error('[squash]', e.message);
    process.exitCode = 2;
  }
}
