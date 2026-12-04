import { CMAES } from './cmaes';
import { DifferentialEvolution } from './differentialEvolution';
import { EvolutionStrategy } from './evolutionStrategy';
import { GeneticAlgorithm } from './genetic';
import { HillClimbing } from './hillClimbing';
import type { Optimizer, OptimizerOptions } from './optimizer';
import { RandomSearch } from './randomSearch';

export type AlgorithmId = 'random' | 'hill' | 'genetic' | 'es' | 'cmaes' | 'de';

export interface AlgorithmInfo {
  id: AlgorithmId;
  /** Display name (Portuguese, like the rest of the UI). */
  name: string;
  short: string;
  create(options: OptimizerOptions): Optimizer;
}

export const algorithms: AlgorithmInfo[] = [
  { id: 'random', name: 'Busca aleatória', short: 'Aleatória', create: (o) => new RandomSearch(o) },
  { id: 'hill', name: 'Subida de encosta', short: 'Encosta', create: (o) => new HillClimbing(o) },
  { id: 'genetic', name: 'Algoritmo genético', short: 'Genético', create: (o) => new GeneticAlgorithm(o) },
  { id: 'es', name: 'Estratégia evolutiva', short: 'Estratégia', create: (o) => new EvolutionStrategy(o) },
  { id: 'cmaes', name: 'CMA-ES', short: 'CMA-ES', create: (o) => new CMAES(o) },
  { id: 'de', name: 'Evolução diferencial', short: 'Diferencial', create: (o) => new DifferentialEvolution(o) },
];

export function algorithmInfo(id: AlgorithmId): AlgorithmInfo {
  const info = algorithms.find((a) => a.id === id);
  if (!info) throw new Error(`Unknown algorithm: ${id}`);
  return info;
}

export type { Optimizer, OptimizerOptions } from './optimizer';
