import { bahrain } from './bahrain';
import { barcelona } from './barcelona';
import type { CircuitData } from './circuit';
import { cota } from './cota';
import { hungaroring } from './hungaroring';
import { imola } from './imola';
import { interlagos } from './interlagos';
import { monaco } from './monaco';
import { monza } from './monza';
import { spielberg } from './spielberg';
import { silverstone } from './silverstone';
import { spa } from './spa';
import { zandvoort } from './zandvoort';

/** The real circuits, in the order the menus list them. */
export const circuitData: CircuitData[] = [
  interlagos, monza, spa, silverstone, monaco, spielberg, zandvoort, cota, barcelona, hungaroring, imola, bahrain,
];
