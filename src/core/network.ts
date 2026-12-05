/**
 * The driver: a tiny fully connected network (inputs → tanh hidden → tanh outputs).
 * Weights live in one flat Float32Array (the genome), which is all the optimisers ever touch.
 * Layout: W1[hidden × inputs], b1[hidden], W2[outputs × hidden], b2[outputs].
 */
export interface NetShape {
  inputs: number;
  hidden: number;
  outputs: number;
}

export function genomeSize(shape: NetShape): number {
  return shape.hidden * shape.inputs + shape.hidden + shape.outputs * shape.hidden + shape.outputs;
}

/**
 * tanh as a rational function (Padé), within 0.025 of the real one and saturating at exactly ±1
 * from |x| = 3. The network runs for every car 60 times a simulated second, and this is several
 * times cheaper than Math.tanh; any smooth squashing function serves a network that is evolved.
 */
export function squash(x: number): number {
  if (x >= 3) return 1;
  if (x <= -3) return -1;
  const x2 = x * x;
  return (x * (27 + x2)) / (27 + 9 * x2);
}

export function forward(
  genome: Float32Array,
  shape: NetShape,
  input: Float32Array,
  hidden: Float32Array,
  output: Float32Array,
): void {
  const { inputs, hidden: h, outputs } = shape;
  let p = 0;
  for (let j = 0; j < h; j++) {
    let sum = 0;
    for (let i = 0; i < inputs; i++) sum += genome[p++] * input[i];
    hidden[j] = sum;
  }
  for (let j = 0; j < h; j++) hidden[j] = squash(hidden[j] + genome[p++]);
  for (let k = 0; k < outputs; k++) {
    let sum = 0;
    for (let j = 0; j < h; j++) sum += genome[p++] * hidden[j];
    output[k] = sum;
  }
  for (let k = 0; k < outputs; k++) output[k] = squash(output[k] + genome[p++]);
}

/** Weight of the connection input i → hidden j. */
export function weightInputHidden(genome: Float32Array, shape: NetShape, i: number, j: number): number {
  return genome[j * shape.inputs + i];
}

/** Weight of the connection hidden j → output k. */
export function weightHiddenOutput(genome: Float32Array, shape: NetShape, j: number, k: number): number {
  const offset = shape.hidden * shape.inputs + shape.hidden;
  return genome[offset + k * shape.hidden + j];
}

/** Where the bias of output k sits in the genome. */
export function outputBiasIndex(shape: NetShape, k: number): number {
  const { inputs, hidden, outputs } = shape;
  return hidden * inputs + hidden + outputs * hidden + k;
}
