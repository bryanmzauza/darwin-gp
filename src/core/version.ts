/**
 * Which simulator a stored driver was trained and timed in.
 *
 * A genome is only a list of weights: what it does depends on everything that turns them into a
 * race. The same weights give another lap, or none, as soon as any of these changes:
 *  - the physics: the car, its controls, the time step;
 *  - the sensors: what the network is fed, and in which order;
 *  - the network itself: its shape, its activation, how the weights are laid out;
 *  - the circuits, a re-import included, and how a track is built from them;
 *  - the lap rule: where the line is, what counts as a lap, when a car is out;
 *  - src/core/fmath.ts, and the order of the operations anywhere in the simulator, since rewriting
 *    an expression into an equivalent one changes the last bits, and the race with them;
 *  - the reference driver, src/core/referenceDriver.ts: no genome reads it, but its laps are the
 *    yardstick the evolved drivers are timed against, and the golden fixture pins them.
 *
 * tests/golden.test.ts drives one stored driver and checks every step of its race, and every built
 * circuit, bit for bit; tests/golden-reference.test.ts drives the reference driver three laps on
 * each circuit and checks every bit of how they end, the car included. Such a change makes them
 * fail; one they happen to miss counts all the same.
 * Either way, all in the same commit: change the code, change the version below, run
 * `npm run golden -- --write` to record the race again, and train the shipped champions again with
 * `npm run champions` and `npm run universal`: they are drivers of one simulator too, and
 * tests/champions.test.ts fails until they are retrained. The golden command refuses to record a
 * different race under the same version, so the two never part: a driver saved with this version
 * is a driver of exactly this simulator. Version 1 is everything before this file existed.
 *
 * The change may leave the stored driver unable to finish (last-bit changes to the maths alone have
 * done it), and then the command stops with "must finish the race". Record another driver instead,
 * one that finishes both laps alone: `npm run golden -- --write --genome <file>`, where the file
 * holds the JSON { trackId, origin, genome }, `genome` being the base64 of its float32 weights,
 * least significant byte first, and `trackId` the circuit it finishes on.
 */
export const BRAIN_VERSION = '2';
