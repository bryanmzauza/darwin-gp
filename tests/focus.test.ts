import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defaultConfig } from '../src/core/config';
import { Episode } from '../src/core/simulation';
import { trackById } from '../src/core/tracks';
import { Trainer } from '../src/core/trainer';
import { resolveFocus, type Followed } from '../src/ui/focus';

const newTrainer = () => new Trainer({ track: trackById('interlagos'), algorithm: 'genetic', popSize: 6, seed: 1, cfg: defaultConfig });

/** Steps the generation on track, failing if it ends: these tests need it still running. */
function race(trainer: Trainer, steps: number): void {
  for (let i = 0; i < steps; i++) assert.equal(trainer.step(), null, `the generation ended after ${i + 1} steps`);
}

describe('the car in focus', () => {
  it('falls back to the leader when nothing is followed, when the episode is another one, or when the car is not in it', () => {
    const trainer = newTrainer();
    race(trainer, 200);
    const { episode } = trainer;
    const leader = episode.leader();
    // A car that is not the leader, so that following it would show.
    const other = episode.cars.find((car) => car !== leader)!;
    const elsewhere = new Episode(trainer.track, episode.cars.map((car) => car.genome), defaultConfig);

    assert.equal(resolveFocus(episode, null), leader);
    assert.equal(resolveFocus(episode, { episode: elsewhere, carId: other.id }), leader);
    assert.equal(resolveFocus(episode, { episode, carId: 999 }), leader);
  });

  it('keeps the followed car while its generation runs, even when it is no longer the leader', () => {
    const trainer = newTrainer();
    const followed: Followed = { episode: trainer.episode, carId: 3 };
    const car = trainer.episode.cars.find((candidate) => candidate.id === 3)!;
    for (let i = 0; i < 200; i++) {
      race(trainer, 1);
      assert.equal(resolveFocus(trainer.episode, followed), car);
    }
    assert.notEqual(trainer.episode.leader(), car, 'car 3 should have fallen behind by now');
  });

  it('drops the followed car when the trainer moves on: setTrack, runGeneration, setAlgorithm and reset', () => {
    const actions: Array<[string, (trainer: Trainer) => void]> = [
      ['setTrack', (trainer) => trainer.setTrack(trackById('monza'))],
      ['runGeneration', (trainer) => trainer.runGeneration()],
      ['setAlgorithm', (trainer) => trainer.setAlgorithm('es')],
      ['reset', (trainer) => trainer.reset()],
    ];
    for (const [name, action] of actions) {
      const trainer = newTrainer();
      race(trainer, 50);
      const followed: Followed = { episode: trainer.episode, carId: 3 };
      action(trainer);
      assert.notEqual(trainer.episode, followed.episode, `${name} should start a new generation`);
      // The new generation has a car 3 too, and it is not the leader: only the episode tells them apart.
      assert.notEqual(trainer.episode.leader().id, 3, name);
      assert.equal(resolveFocus(trainer.episode, followed), trainer.episode.leader(), name);
    }
  });
});
