/**
 * The driver: a tiny fully connected network (inputs → tanh hidden → tanh outputs).
 * Weights live in one flat Float32Array (the genome), which is all the optimisers ever touch.
 * Layout: W1[hidden × inputs], b1[hidden], W2[outputs × hidden], b2[outputs], and for a
 * recurrent network R[hidden × hidden] at the end.
 */
export interface NetShape {
  inputs: number;
  hidden: number;
  outputs: number;
  /** Elman memory: each hidden neuron also reads the whole hidden layer of the previous step. */
  recurrent: boolean;
}

export function genomeSize(shape: NetShape): number {
  const { inputs, hidden, outputs } = shape;
  return hidden * inputs + hidden + outputs * hidden + outputs + (shape.recurrent ? hidden * hidden : 0);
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

/** The previous step's hidden layer, copied aside while the new one is computed in place. */
let previous = new Float32Array(0);

/**
 * One decision. `hidden` holds the activations of the hidden layer on return; a recurrent
 * network also reads it on entry as the previous step's state, so it must start at zero.
 */
export function forward(
  genome: Float32Array,
  shape: NetShape,
  input: Float32Array,
  hidden: Float32Array,
  output: Float32Array,
): void {
  const { inputs, hidden: h, outputs } = shape;
  if (shape.recurrent) {
    if (previous.length < h) previous = new Float32Array(h);
    previous.set(hidden.subarray(0, h));
  }
  let p = 0;
  let r = h * inputs + h + outputs * h + outputs;
  for (let j = 0; j < h; j++) {
    let sum = 0;
    for (let i = 0; i < inputs; i++) sum += genome[p++] * input[i];
    if (shape.recurrent) for (let i = 0; i < h; i++) sum += genome[r++] * previous[i];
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

/**
 * Where the bias of output k sits in the genome. Not "the last weight": a recurrent network
 * keeps its recurrent weights after the output biases.
 */
export function outputBiasIndex(shape: NetShape, k: number): number {
  const { inputs, hidden, outputs } = shape;
  return hidden * inputs + hidden + outputs * hidden + k;
}

/** Weight of the recurrent connection from hidden i (previous step) → hidden j. */
export function weightHiddenHidden(genome: Float32Array, shape: NetShape, i: number, j: number): number {
  const { inputs, hidden, outputs } = shape;
  return genome[hidden * inputs + hidden + outputs * hidden + outputs + j * hidden + i];
}
