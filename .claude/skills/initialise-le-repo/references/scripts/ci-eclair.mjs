/**
 * CI éclair (modèle du pack, à brancher sur le ci.yml du projet) : sur une PR, quand **tous** les fichiers changés
 * depuis le dernier HEAD vert de cette PR sont `README.md` ou sous
 * `docs/img/` (le seul commit d'après la Release, à « Finalise la version » :
 * aperçus du README et compteurs de commits), les checks requis de ci.yml
 * répondent sans relancer builds, tests ni e2e. Sinon, CI complète.
 * Sur `main`, ci.yml ne l'appelle pas : tout tourne.
 *
 * Dernier HEAD vert = HEAD du run de ci.yml réussi le plus récent sur la
 * branche de la PR **et qui a vraiment tourné** : le run d'une PR en brouillon
 * peut sauter tous ses jobs et finir « réussi » sans rien tester. Il doit être un ancêtre du HEAD courant (pas de
 * force-push depuis), et la base de la PR ne doit pas avoir bougé depuis ce
 * run (le run d'une PR teste la fusion avec la base : une base qui a bougé
 * n'a jamais été testée avec cette branche). Un fichier renommé compte par
 * ses deux chemins. Le moindre doute (pas de run vert, base inconnue ou
 * différente, API en erreur, comparaison tronquée) → CI complète.
 *
 * Usage (job `changes` de ci.yml) :
 *   GH_TOKEN=… GITHUB_REPOSITORY=o/r HEAD_SHA=… HEAD_REF=… BASE_SHA=… node scripts/ci-eclair.mjs
 *   CI_WORKFLOW=tests.yml : nom du fichier du workflow de PR s'il ne s'appelle pas ci.yml.
 *   CI_JOB_CHANGES=« nom du job » : job qui doit avoir réussi pour qu'un run compte,
 *   à donner quand un job de synthèse tourne même sur un brouillon (son `name:`
 *   exact dans CI_WORKFLOW : un autre nom, et la CI n'est jamais éclair). Absent :
 *   au moins un job réussi suffit.
 * Écrit `eclair=true|false` dans $GITHUB_OUTPUT (sinon sur stdout). Sort
 * toujours 0 : une erreur vaut CI complète.
 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

/** Limite de fichiers d'une comparaison de l'API GitHub : au-delà, liste tronquée. */
const MAX_FICHIERS = 300;

const sansRelance = (fichier) => fichier === 'README.md' || fichier.startsWith('docs/img/');

/** Runs réussis, hors `headSha`, du plus récent au plus ancien. */
function runsVerts(runs, headSha) {
  return runs
    .filter((r) => r.conclusion === 'success' && r.head_sha !== headSha)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}

/** Run réussi le plus récent, hors `headSha` ; null sinon. */
function dernierRunVert(runs, headSha) {
  return runsVerts(runs, headSha)[0] ?? null;
}

/** Le run a-t-il vraiment tourné ? (jobs de GET …/actions/runs/{id}/jobs ; `nomJob` : ce job-là doit avoir réussi) */
export function runAnalyse(jobs, nomJob = '') {
  return (jobs ?? []).some((j) => j.conclusion === 'success' && (!nomJob || j.name === nomJob));
}

/** HEAD du run réussi le plus récent, hors `headSha` ; null sinon. */
export function dernierHeadVert(runs, headSha) {
  return dernierRunVert(runs, headSha)?.head_sha ?? null;
}

/** SHA de la base de la PR au moment du run (champ `pull_requests` de l'API) ; null si inconnue. */
export function baseDuRun(run, headRef) {
  const prs = run?.pull_requests ?? [];
  const pr = prs.find((p) => p.head?.ref === headRef) ?? prs[0];
  return pr?.base?.sha ?? null;
}

/** { eclair, raison } d'après le HEAD vert, les bases (run vert / actuelle) et la comparaison HEAD vert...HEAD. */
export function decisionEclair({headVert, baseVert, baseActuelle, comparaison}) {
  if (!headVert) return {eclair: false, raison: 'aucun HEAD vert dans cette PR : CI complète.'};
  if (!baseVert || !baseActuelle || baseVert !== baseActuelle) {
    return {eclair: false, raison: `base de la PR inconnue ou changée depuis ${headVert} (${baseVert ?? '?'} → ${baseActuelle ?? '?'}) : CI complète.`};
  }
  if (!comparaison || comparaison.status !== 'ahead') {
    return {eclair: false, raison: `${headVert} n’est pas un ancêtre du HEAD (${comparaison?.status ?? 'comparaison absente'}) : CI complète.`};
  }
  const entrees = comparaison.files ?? [];
  if (entrees.length >= MAX_FICHIERS) {
    return {eclair: false, raison: `comparaison tronquée (${entrees.length} fichiers) : CI complète.`};
  }
  // Un renommage compte par ses deux chemins : déplacer du code sous docs/img/ le retire d'ailleurs.
  const fichiers = entrees.flatMap((f) => (f.previous_filename ? [f.previous_filename, f.filename] : [f.filename]));
  const autres = fichiers.filter((f) => !sansRelance(f));
  if (autres.length) {
    return {eclair: false, raison: `changé depuis ${headVert} hors README.md / docs/img/ : ${autres.join(', ')} → CI complète.`};
  }
  return {eclair: true, raison: `depuis ${headVert} (vert), seulement README.md / docs/img/ : CI éclair.`};
}

// --- Ligne de commande ------------------------------------------------------

async function gh(chemin) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'ci-eclair',
  };
  const jeton = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (jeton) headers.Authorization = `Bearer ${jeton}`;
  const res = await fetch(`https://api.github.com${chemin}`, {headers});
  if (!res.ok) throw new Error(`${chemin} → ${res.status}`);
  return res.json();
}

async function decider() {
  const {GITHUB_REPOSITORY: slug, HEAD_SHA: headSha, HEAD_REF: headRef, BASE_SHA: baseActuelle} = process.env;
  // Fichier du workflow de PR dont on lit les runs verts (ci.yml par défaut).
  const workflow = process.env.CI_WORKFLOW || 'ci.yml';
  if (!slug || !headSha || !headRef || !baseActuelle) throw new Error('GITHUB_REPOSITORY, HEAD_SHA, HEAD_REF et BASE_SHA requis');
  const {workflow_runs: runs = []} = await gh(
    `/repos/${slug}/actions/workflows/${workflow}/runs?event=pull_request&status=success&per_page=30&branch=${encodeURIComponent(headRef)}`,
  );
  // Le plus récent run vert qui a vraiment tourné (pas un brouillon sauté).
  let runVert = null;
  for (const r of runsVerts(runs, headSha).slice(0, 10)) {
    const {jobs = []} = await gh(`/repos/${slug}/actions/runs/${r.id}/jobs?per_page=100`);
    if (runAnalyse(jobs, process.env.CI_JOB_CHANGES)) {
      runVert = r;
      break;
    }
  }
  const headVert = runVert?.head_sha ?? null;
  const baseVert = baseDuRun(runVert, headRef);
  const comparaison = headVert && baseVert === baseActuelle ? await gh(`/repos/${slug}/compare/${headVert}...${headSha}`) : null;
  return decisionEclair({headVert, baseVert, baseActuelle, comparaison});
}

async function principal() {
  let d;
  try {
    d = await decider();
  } catch (e) {
    d = {eclair: false, raison: `${e.message} : CI complète.`};
  }
  console.log(`[ci-eclair] ${d.raison}`);
  const ligne = `eclair=${d.eclair}\n`;
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, ligne);
  else process.stdout.write(ligne);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await principal();
}
