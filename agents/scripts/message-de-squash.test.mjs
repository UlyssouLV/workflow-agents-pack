/** Tests du message de squash : node --test agents/scripts/message-de-squash.test.mjs */
import assert from 'node:assert/strict';
import {test} from 'node:test';

import {corpsDuSquash, neutraliser} from './message-de-squash.mjs';

const MARQUEUR = /\[\s*(skip ci|ci skip|no ci|skip actions|actions skip)\s*\]|skip-checks\s*:\s*true/i;

test('un marqueur cité au milieu d’une phrase, qui coupait la CI de la base, ne coupe plus rien', () => {
  const corps = corpsDuSquash([
    'Un commit (#1)\n',
    'Pas de CI sur une PR en brouillon, option CI du commit\n\npassent la PR en prête ou en brouillon ; jamais [skip ci], que le squash\nrecopierait sur la base.\n',
  ]);
  assert.doesNotMatch(corps, MARQUEUR);
  assert.match(corps, /jamais « skip ci », que le squash/);
});

test('chaque marqueur de GitHub est neutralisé, quelle que soit la casse', () => {
  for (const m of ['[skip ci]', '[ci skip]', '[no ci]', '[skip actions]', '[actions skip]', '[Skip CI]', 'skip-checks: true', 'skip-checks:true']) {
    assert.doesNotMatch(neutraliser(`avant ${m} après`), MARQUEUR, m);
  }
});

test('un texte sans marqueur est rendu tel quel', () => {
  const texte = 'Lien [doc](https://exemple.fr) et [ci] seul, skip-checks: false';
  assert.equal(neutraliser(texte), texte);
});

test('plusieurs commits : une puce par commit, corps et co-auteurs gardés', () => {
  assert.equal(
    corpsDuSquash(['Un\r\n\r\ndétail\r\n', '\nDeux\n\nCo-Authored-By: X <x@exemple.fr>\n', '\n']),
    '* Un\n\ndétail\n\n* Deux\n\nCo-Authored-By: X <x@exemple.fr>\n',
  );
});

test('un seul commit : son corps, sans répéter le sujet', () => {
  assert.equal(corpsDuSquash(['Sujet\n\ncorps\n', '\n']), 'corps\n');
});
