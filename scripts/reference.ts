/**
 * Drives every real circuit (and a few procedural ones) with the hand-written reference driver.
 *
 *   npm run reference
 *
 * Proves the circuits are drivable with this physics, gives the evolved drivers a lap time to aim
 * at, and checks the car against reality: the flying lap should land near the pole time.
 */
import { defaultConfig } from '../src/core/config';
import { referenceDrive } from '../src/core/referenceDriver';
import { inspectTrack } from '../src/core/track';
import { circuits, generateTrack, trackById } from '../src/core/tracks';

const tracks = [...circuits.map((c) => trackById(c.id)), ...[1, 2, 3, 4, 5].map(generateTrack)];

console.log('| Pista | Extensão (oficial) | Desnível | Rampa máx. | Raio mín. | Inclinação lateral máx. | Sentido | Volta de referência | Pole (aprox.) | Diferença |');
console.log('|---|---|---|---|---|---|---|---|---|---|');
for (const track of tracks) {
  const report = inspectTrack(track);
  const result = referenceDrive(track, defaultConfig);
  // The first lap starts from a standstill; the best of the others is the flying lap.
  const flying = Math.min(...result.laps.slice(1));
  const lap = result.offAt !== null ? `saiu aos ${result.offAt.toFixed(0)} m` : `${flying.toFixed(1)} s`;
  const info = track.info;
  const difference = info && result.offAt === null ? `${flying > info.poleReference ? '+' : ''}${((flying / info.poleReference - 1) * 100).toFixed(1)}%` : '-';
  console.log(
    `| ${track.name} | ${(track.length / 1000).toFixed(3)} km${info ? ` (${(info.officialLength / 1000).toFixed(3)})` : ''} | ` +
      `${(track.maxZ - track.minZ).toFixed(0)} m | ${(report.maxGrade * 100).toFixed(1)}% | ${report.minRadius.toFixed(1)} m | ` +
      `${report.maxBankDeg.toFixed(1)}° | ${info ? (info.direction === 'clockwise' ? 'horário' : 'anti-horário') : '-'} | ${lap} | ` +
      `${info ? `${info.poleReference} s` : '-'} | ${difference} |`,
  );
}
