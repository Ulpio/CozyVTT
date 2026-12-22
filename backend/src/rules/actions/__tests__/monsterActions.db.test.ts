/**
 * Every attack in the monster book reads: each creature action whose text says
 * "para atingir" must parse, except the few entries the book itself got wrong
 * (listed by name below). Reads the compendium's monster data file
 * (materiais/.compendio/data/mm/monster.json, git-ignored); skips when absent.
 */

import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import { npcActions } from '../catalogue';
import { parseMonsterAction, parseMonsterSaveAction } from '../monsterActions';

const FILE = resolve(__dirname, '../../../../../materiais/.compendio/data/mm/monster.json');

// "Creature: Action" pairs whose source text is not one readable attack.
const KNOWN_DEFECTS = new Set<string>([
  'Abolete: Cauda', // the bonus is a stray symbol, not a number
  'Goristro: Ataques Múltiplos', // a multiattack, with its attacks inside its text
  'Marilith: Ataques Múltiplos',
  'Dragão de Bronze Adulto: Ataques Múltiplos',
  'Dragão de Latão Adulto: Ataques Múltiplos',
  'Dao: Ataques Múltiplos',
  'Gorila Gigante: Ataques Múltiplos',
  'Inumano: Imitar', // the book merged it with the kenku's Espada Curta attack
]);

interface RawMonster {
  name: string;
  statBlock?: { actions?: { name?: string; description?: string }[] };
}

const present = existsSync(FILE);
if (!present) console.warn(`monsterActions.db: ${FILE} not found (the compendium data is private); skipping.`);

(present ? it : it.skip)('parses every action that says "para atingir"', () => {
  const monsters: RawMonster[] = JSON.parse(readFileSync(FILE, 'utf8'));
  let total = 0;
  const allowed: string[] = [];
  const unparsed: string[] = [];
  for (const m of monsters) {
    for (const a of m.statBlock?.actions ?? []) {
      if (!a.description?.includes('para atingir')) continue;
      total += 1;
      const key = `${m.name}: ${a.name}`;
      if (parseMonsterAction(a.description)) continue;
      (KNOWN_DEFECTS.has(key) ? allowed : unparsed).push(key);
    }
  }
  console.log(`monsterActions.db: ${monsters.length} monsters, ${total} attacks checked, ${allowed.length} known defects, ${unparsed.length} unparsed`);
  expect(unparsed).toEqual([]);
  expect(allowed.sort()).toEqual([...KNOWN_DEFECTS].sort());
});

// "Creature: Action" pairs with a save DC whose text is not one readable save.
const KNOWN_SAVE_DEFECTS = new Set<string>([
  'Goristro: Ataques Múltiplos', // a multiattack with a save inside one of its attacks
  'Observador: Raios Oculares', // a menu of ten rays, each with its own save
  'Observador Zumbi: Raios Oculares',
  'Tirano da Morte: Raios Oculares',
]);

interface RawMonsterAll {
  name: string;
  statBlock?: Record<string, { name?: string; description?: string }[] | undefined>;
}

(present ? it : it.skip)('reads every action that names a "teste de resistência … CD"', () => {
  const monsters: RawMonsterAll[] = JSON.parse(readFileSync(FILE, 'utf8'));
  let total = 0;
  let read = 0;
  const allowed: string[] = [];
  const unread: string[] = [];
  for (const m of monsters) {
    for (const list of ['actions', 'bonusActions', 'reactions']) {
      for (const a of m.statBlock?.[list] ?? []) {
        const d = a.description ?? '';
        if (!/teste de resist[êe]ncia[^.]{0,40}CD\s*\d/i.test(d)) continue;
        total += 1;
        const key = `${m.name}: ${a.name}`;
        if (parseMonsterSaveAction(a.name ?? '', d) || parseMonsterAction(d)?.onHitSave) {
          read += 1;
          continue;
        }
        (KNOWN_SAVE_DEFECTS.has(key) ? allowed : unread).push(key);
      }
    }
  }
  console.log(`monsterActions.db: ${total} save actions, ${read} read, ${allowed.length} known defects, ${unread.length} unread`);
  if (unread.length) console.log(unread.join('\n'));
  expect(unread).toEqual([]);
  expect(allowed.sort()).toEqual([...KNOWN_SAVE_DEFECTS].sort());
});

(present ? it : it.skip)('lists every attack made at reach or thrown both ways, and no other', () => {
  const monsters: RawMonsterAll[] = JSON.parse(readFileSync(FILE, 'utf8'));
  let both = 0;
  for (const m of monsters) {
    const listed = npcActions(m.statBlock as never);
    for (const list of ['actions', 'bonusActions', 'reactions']) {
      (m.statBlock?.[list] ?? []).forEach((a, i) => {
        const d = (a.description ?? '').split('Acerto:')[0];
        const melee = listed.find((s) => s.option.id === `npc:${list}:${i}`);
        const thrown = listed.find((s) => s.option.id === `npc:${list}:${i}:thrown`);
        if (melee?.option.resolution !== 'attack') return;
        const twoRanges = !/^Arco/.test(a.name ?? '') && /alcance [\d,]+ m\b(?!\s*\/).*\d\s*m?\s*\/\s*\d+\s*m/.test(d);
        expect([m.name, a.name, thrown !== undefined]).toEqual([m.name, a.name, twoRanges]);
        if (!thrown) return;
        both += 1;
        expect(melee.option).toMatchObject({ meleeWeapon: true, reach: { normal: 5 } });
        expect([[20, 60], [30, 120]]).toContainEqual([(thrown.option.reach as { normal: number }).normal, (thrown.option.reach as { long: number }).long]);
      });
    }
  }
  console.log(`monsterActions.db: ${both} attacks at reach or thrown`);
  expect(both).toBeGreaterThan(30);
});
