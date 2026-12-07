import type { Car, Episode } from '../core/simulation';

/**
 * A car picked in the timing tower. It is tied to the generation it races in: car ids start
 * again from 0 in every generation, so an id alone would jump to a stranger when the trainer
 * moves on.
 */
export interface Followed {
  episode: Episode;
  carId: number;
}

/**
 * The car the view and the panels show: the followed one while its generation is on track,
 * otherwise the leader.
 */
export function resolveFocus(episode: Episode, followed: Followed | null): Car {
  if (followed && followed.episode === episode) {
    for (const car of episode.cars) if (car.id === followed.carId) return car;
  }
  return episode.leader();
}
