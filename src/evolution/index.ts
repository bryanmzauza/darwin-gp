import { DifferentialEvolution } from './differentialEvolution';
import { EvolutionStrategy } from './evolutionStrategy';
import { GeneticAlgorithm } from './genetic';
import { HillClimbing } from './hillClimbing';
import type { Optimizer, OptimizerOptions } from './optimizer';
import { RandomSearch } from './randomSearch';

export type AlgorithmId = 'random' | 'hill' | 'genetic' | 'es' | 'de';

export interface AlgorithmInfo {
  id: AlgorithmId;
  /**
   * Name in the benchmark's output. The page reads `algo.<id>` from its dictionary instead, which
   * has this same name in Portuguese (a test keeps the two equal).
   */
  name: string;
  create(options: OptimizerOptions): Optimizer;
}

export const algorithms: AlgorithmInfo[] = [
  { id: 'random', name: 'Busca aleatória', create: (o) => new RandomSearch(o) },
  { id: 'hill', name: 'Subida de encosta', create: (o) => new HillClimbing(o) },
  { id: 'genetic', name: 'Algoritmo genético', create: (o) => new GeneticAlgorithm(o) },
  { id: 'es', name: 'Estratégia evolutiva', create: (o) => new EvolutionStrategy(o) },
  { id: 'de', name: 'Evolução diferencial', create: (o) => new DifferentialEvolution(o) },
];

export function algorithmInfo(id: AlgorithmId): AlgorithmInfo {
  const info = algorithms.find((a) => a.id === id);
  if (!info) throw new Error(`Unknown algorithm: ${id}`);
  return info;
}

export type { Optimizer, OptimizerOptions } from './optimizer';
