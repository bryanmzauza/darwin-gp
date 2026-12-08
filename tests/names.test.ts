import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ADJECTIVES, ANIMALS, generateName, validateName } from '../src/core/names';
import { createRng } from '../src/core/rng';

describe('generated driver names', () => {
  it("agrees the adjective with the animal's gender", () => {
    const rng = createRng(1);
    for (let i = 0; i < 500; i++) {
      const name = generateName(rng);
      const match = /^(\S+) (\S+) (\d{1,2})$/.exec(name);
      assert.ok(match, name);
      const animal = ANIMALS.find((candidate) => candidate.name === match[1]);
      assert.ok(animal, name);
      assert.ok(ADJECTIVES.some((adjective) => adjective[animal.gender] === match[2]), name);
      const number = Number(match[3]);
      assert.ok(number >= 1 && number <= 99, name);
    }
  });

  it('gives the same name for the same seed', () => {
    assert.equal(generateName(createRng(42)), generateName(createRng(42)));
  });

  it('avoids a name already taken', () => {
    const first = generateName(createRng(7));
    assert.notEqual(generateName(createRng(7), new Set([first])), first);
  });

  it('every generated name passes validateName unchanged', () => {
    // 99 is the longest number, so each pair is tried at its longest.
    const refused = ANIMALS.flatMap((animal) =>
      ADJECTIVES.map((adjective) => `${animal.name} ${adjective[animal.gender]} 99`).filter((name) => validateName(name) !== name),
    );
    assert.deepEqual(refused, []);
  });
});

describe('names typed in', () => {
  it('keeps a clean name and tidies spaces', () => {
    assert.equal(validateName('  Onça   Ligeira 4 '), 'Onça Ligeira 4');
    assert.equal(validateName('Lobo-Guará'), 'Lobo-Guará');
    assert.equal(validateName('Emu'), 'Emu');
    assert.equal(validateName('a'.repeat(24)), 'a'.repeat(24));
  });

  it('refuses names too short, too long, empty or with other characters', () => {
    for (const text of ['', '   ', 'ab', 'a'.repeat(25), 'Lobo!', '<b>Lobo</b>', 'Lobo 🚀', '123', '---']) {
      assert.equal(validateName(text), null, JSON.stringify(text));
    }
  });

  it('refuses a blocked word in any case or accent', () => {
    assert.equal(validateName('Lobo PORRA'), null);
    assert.equal(validateName('Pórra Veloz'), null);
    // Only a whole word counts: this one merely contains a blocked word.
    assert.equal(validateName('Disputa Veloz'), 'Disputa Veloz');
  });
});
