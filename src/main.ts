import { defaultConfig } from './core/config';
import { isOut, scoreCar } from './core/simulation';
import type { Track } from './core/track';
import { circuits, DEFAULT_TRACK_ID, generateTrack, trackById } from './core/tracks';
import { Trainer, type GenerationRecord } from './core/trainer';
import { algorithms, type AlgorithmId } from './evolution';
import { decimal, formatLap, liveryColors } from './ui/canvas';
import { CircuitPanel } from './ui/circuitPanel';
import { Renderer3D, type Camera3D } from './ui/gl/renderer3d';
import { Minimap } from './ui/minimap';
import { HistoryChart } from './ui/historyChart';
import { NetworkView } from './ui/networkView';
import { TrackRenderer } from './ui/renderer';
import { Telemetry } from './ui/telemetry';

const cfg = defaultConfig;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const hints: Record<AlgorithmId, string> = {
  random:
    'Sorteia pilotos novos a cada geração e guarda só o melhor. É a régua: quem não ganha dela não está aprendendo.',
  hill: 'Um piloto só. Testa variações dele e troca apenas quando alguma vai mais longe. Alonga o passo quando acerta, encurta quando erra e, se empacar, recomeça de um piloto novo sem perder o campeão.',
  genetic: 'Uma população inteira: os melhores viram pais, os filhos misturam os genes e sofrem mutações.',
  es: 'Ajusta uma distribuição de pilotos: move a média na direção dos melhores e regula sozinha o tamanho do passo. Nos testes, é a que aprende os circuitos reais mais depressa.',
  de: 'Cada piloto enfrenta um desafiante: ele mesmo, puxado na direção de um dos melhores e empurrado pela diferença entre outros dois. Fica quem for melhor, e a força do puxão se ajusta pelo que deu certo.',
};

const statusLabel = {
  running: 'na pista',
  crashed: 'saiu da pista',
  spun: 'rodou',
  stalled: 'parou',
  finished: 'completou',
  timeout: 'sem tempo',
} as const;

// ---------- Starting state, reproducible through the URL: ?seed=7&track=monza&algo=es&view=tv&speed=max ----------

const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed')) || 1;
const requestedAlgorithm = params.get('algo');
const startAlgorithm: AlgorithmId = algorithms.some((a) => a.id === requestedAlgorithm)
  ? (requestedAlgorithm as AlgorithmId)
  : 'genetic';
const tracks: Track[] = circuits.map((c) => trackById(c.id));

/** A circuit id or a procedural `seed-<n>`; anything else falls back to the default circuit. */
function requestedTrack(id: string | null): Track {
  if (id) {
    const known = tracks.find((t) => t.id === id);
    if (known) return known;
    if (/^seed-\d{1,9}$/.test(id)) {
      const track = trackById(id);
      tracks.push(track);
      return track;
    }
  }
  return trackById(DEFAULT_TRACK_ID);
}
const startTrack = requestedTrack(params.get('track'));

const trainer = new Trainer({ track: startTrack, algorithm: startAlgorithm, popSize: 60, seed, cfg });
const renderer = new TrackRenderer($<HTMLCanvasElement>('track'));
renderer.mode = 'overview';
const canvas3d = $<HTMLCanvasElement>('track3d');
const renderer3d = Renderer3D.create(canvas3d);
const minimap = new Minimap($<HTMLCanvasElement>('minimap'));
const telemetry = new Telemetry($<HTMLCanvasElement>('telemetry'), cfg);
const networkView = new NetworkView($<HTMLCanvasElement>('network'), cfg);
const historyChart = new HistoryChart($<HTMLCanvasElement>('history'));
renderer.setTrack(trainer.track);
renderer3d?.setTrack(trainer.track);

let paused = false;
/** Set when the GPU takes the WebGL context away: from then on the page is 2D only. */
let glLost = false;
const speeds = [
  { id: '1', label: '1×', steps: 1 },
  { id: '4', label: '4×', steps: 4 },
  { id: '16', label: '16×', steps: 16 },
  { id: 'max', label: 'Máxima', steps: 0 },
];
/** Physics steps per frame; 0 means "as many as fit in the frame". */
let stepsPerFrame = speeds.find((s) => s.id === params.get('speed'))?.steps ?? 4;
let milestones = { halfLap: false, firstLap: false, fullRace: false, lapRecord: Infinity };

// ---------- Log ----------

const logList = $<HTMLOListElement>('log');

function log(text: string, generation = trainer.generation): void {
  logList.querySelector('.empty')?.remove();
  const item = document.createElement('li');
  const when = document.createElement('span');
  when.className = 'when';
  when.textContent = `Ger. ${generation}`;
  const what = document.createElement('span');
  what.textContent = text;
  item.append(when, what);
  logList.prepend(item);
  while (logList.children.length > 9) logList.lastElementChild?.remove();
}

function clearLog(): void {
  logList.replaceChildren();
  milestones = { halfLap: false, firstLap: false, fullRace: false, lapRecord: Infinity };
}

function onGeneration(record: GenerationRecord): void {
  if (!milestones.halfLap && record.bestLaps >= 0.5) {
    milestones.halfLap = true;
    if (record.bestLaps < 1) log('Um carro passou da metade da volta.', record.generation);
  }
  if (!milestones.firstLap && record.bestLaps >= 1) {
    milestones.firstLap = true;
    log('Primeira volta completa.', record.generation);
  }
  if (!milestones.fullRace && record.finished) {
    milestones.fullRace = true;
    log(`Corrida completa: ${cfg.targetLaps} voltas seguidas sem sair da pista.`, record.generation);
  }
  if (record.bestLapTime !== null && record.bestLapTime < milestones.lapRecord * 0.97) {
    if (milestones.lapRecord < Infinity) log(`Melhor volta caiu para ${formatLap(record.bestLapTime)}.`, record.generation);
    milestones.lapRecord = record.bestLapTime;
  }
  telemetry.clear();
  historyChart.draw(trainer.history);
}

// ---------- Controls ----------

const algorithmBox = $<HTMLDivElement>('algorithms');
const algorithmHint = $<HTMLParagraphElement>('algorithm-hint');

function refreshAlgorithms(): void {
  for (const button of algorithmBox.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.id === trainer.algorithm));
  }
  algorithmHint.textContent = hints[trainer.algorithm];
}

for (const algorithm of algorithms) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.id = algorithm.id;
  button.textContent = algorithm.name;
  button.addEventListener('click', () => {
    if (algorithm.id === trainer.algorithm) return;
    trainer.setAlgorithm(algorithm.id);
    telemetry.clear();
    log(`Troca de algoritmo: ${algorithm.name}. Os pilotos atuais seguem na pista.`);
    refreshAlgorithms();
  });
  algorithmBox.append(button);
}
refreshAlgorithms();

const circuitPanel = new CircuitPanel(
  $<HTMLButtonElement>('track-button'),
  $<HTMLDivElement>('track-list'),
  $<HTMLDivElement>('circuit-card'),
  (track) => changeTrack(track),
);

function changeTrack(track: Track): void {
  trainer.setTrack(track);
  renderer.setTrack(track);
  if (!glLost) renderer3d?.setTrack(track);
  telemetry.clear();
  const learned = trainer.history.length > 0;
  milestones = { halfLap: false, firstLap: false, fullRace: false, lapRecord: Infinity };
  log(`Novo circuito: ${track.name}.${learned ? ' Os pilotos levam o que aprenderam no anterior.' : ''}`);
  circuitPanel.show(tracks, track);
}

$('new-track').addEventListener('click', () => {
  const track = generateTrack(1 + Math.floor(Math.random() * 9999));
  if (!tracks.some((t) => t.id === track.id)) tracks.push(track);
  changeTrack(track);
});
circuitPanel.show(tracks, trainer.track);

const population = $<HTMLSelectElement>('population');
// Some browsers restore a form control's value on reload; the trainer is what decides.
population.value = String(trainer.popSize);

function restart(): void {
  trainer.reset(Number(population.value));
  telemetry.clear();
  clearLog();
  historyChart.draw(trainer.history);
}

population.addEventListener('change', restart);
$('reset').addEventListener('click', restart);

const pauseButton = $<HTMLButtonElement>('pause');
pauseButton.addEventListener('click', () => {
  paused = !paused;
  pauseButton.textContent = paused ? 'Continuar' : 'Pausar';
});

const speedBox = $<HTMLDivElement>('speeds');
for (const speed of speeds) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = speed.label;
  button.setAttribute('aria-pressed', String(speed.steps === stepsPerFrame));
  button.addEventListener('click', () => {
    stepsPerFrame = speed.steps;
    for (const other of speedBox.querySelectorAll('button')) other.setAttribute('aria-pressed', String(other === button));
  });
  speedBox.append(button);
}

type View = Camera3D | 'map';
const views: Array<{ id: View; label: string }> = [
  { id: 'chase', label: 'Perseguição' },
  { id: 'tv', label: 'TV' },
  { id: 'onboard', label: 'Onboard' },
  { id: 'aerial', label: 'Aérea' },
  { id: 'map', label: 'Mapa' },
];
// Without WebGL 2 only the flat map is available. `?view=` picks the starting camera.
const requestedView = views.find((option) => option.id === params.get('view'))?.id;
let view: View = renderer3d ? (requestedView ?? 'chase') : 'map';
const viewBox = $<HTMLDivElement>('views');
const trackCanvas = $<HTMLCanvasElement>('track');
const minimapCanvas = $<HTMLCanvasElement>('minimap');

function applyView(): void {
  canvas3d.hidden = view === 'map';
  trackCanvas.hidden = view !== 'map';
  minimapCanvas.hidden = view === 'map' || view === 'aerial';
  for (const button of viewBox.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.id === view));
  }
}

for (const option of views) {
  if (!renderer3d && option.id !== 'map') continue;
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.id = option.id;
  button.textContent = option.label;
  button.addEventListener('click', () => {
    view = option.id;
    renderer3d?.resetCamera();
    applyView();
  });
  viewBox.append(button);
}
applyView();

// A GPU reset, or the browser reclaiming the context on a weak GPU, leaves WebGL drawing nothing.
// Fall back to the 2D map for good, exactly as when WebGL 2 is missing.
canvas3d.addEventListener('webglcontextlost', () => {
  glLost = true;
  view = 'map';
  for (const button of viewBox.querySelectorAll<HTMLButtonElement>('button')) if (button.dataset.id !== 'map') button.remove();
  applyView();
  log('A vista 3D parou (a placa de vídeo liberou o contexto WebGL). O treino segue no mapa 2D.');
});

// ---------- Read-outs ----------

const statGeneration = $('stat-generation');
const statRunning = $('stat-running');
const statLap = $('stat-lap');
const statRecord = $('stat-record');
const tower = $<HTMLOListElement>('tower');
const scoreBox = $<HTMLDListElement>('score');

const TOWER_ROWS = 6;
const towerCells = Array.from({ length: TOWER_ROWS }, (_, row) => {
  const item = document.createElement('li');
  const cells = ['pos', 'livery', 'car', 'state', 'gap'].map((name) => {
    const cell = document.createElement('span');
    cell.className = name;
    item.append(cell);
    return cell;
  });
  cells[0].textContent = String(row + 1);
  tower.append(item);
  return { item, livery: cells[1], car: cells[2], state: cells[3], gap: cells[4], id: -1 };
});

const scoreCells = ['Distância percorrida', 'Ritmo nas voltas completas', 'Saída, rodada ou parada', 'Total'].map((label, i) => {
  const term = document.createElement('dt');
  term.textContent = label;
  const value = document.createElement('dd');
  if (i === 3) {
    term.className = 'total';
    value.className = 'total';
  }
  scoreBox.append(term, value);
  return value;
});

function refreshReadouts(): void {
  const { episode } = trainer;
  const leader = episode.leader();

  statGeneration.textContent = String(trainer.generation);
  statRunning.textContent = `${episode.running} de ${episode.cars.length}`;
  let lap = trainer.bestLapTime ?? Infinity;
  for (const car of episode.cars) lap = Math.min(lap, car.bestLap);
  statLap.textContent = lap < Infinity ? formatLap(lap) : 'sem volta';
  statRecord.textContent = `${(trainer.champion?.fitness ?? 0).toFixed(0)} pts`;
  circuitPanel.setBestLap(lap < Infinity ? lap : null);

  // Like a timing tower: cars still racing first, retired cars below, each group by distance.
  const out = (car: (typeof episode.cars)[number]) => (isOut(car) ? 1 : 0);
  const ranked = [...episode.cars].sort((a, b) => out(a) - out(b) || b.progress - a.progress);
  towerCells.forEach((row, i) => {
    const car = ranked[i];
    row.item.hidden = !car;
    if (!car) return;
    const distance = Math.max(0, car.progress);
    row.item.classList.toggle('leader', car === leader);
    row.item.classList.toggle('out', out(car) === 1);
    if (row.id !== car.id) {
      row.id = car.id;
      const livery = liveryColors(car.id);
      row.livery.style.background = `linear-gradient(${livery.primary} 62%, ${livery.secondary} 62%)`;
      row.car.textContent = `nº ${car.id + 1}`;
    }
    row.state.textContent = statusLabel[car.status];
    if (i === 0) row.gap.textContent = `${decimal(distance / trainer.track.length, 2)} voltas`;
    else if (out(car)) row.gap.textContent = `aos ${distance.toFixed(0)} m`;
    else row.gap.textContent = `−${Math.max(0, ranked[0].progress - car.progress).toFixed(0)} m`;
  });

  const score = scoreCar(leader, trainer.track, cfg);
  scoreCells[0].textContent = `+${decimal(score.progress, 1)}`;
  scoreCells[1].textContent = `+${decimal(score.pace, 1)}`;
  scoreCells[2].textContent = score.penalty > 0 ? `−${score.penalty.toFixed(0)}` : '0';
  scoreCells[3].textContent = `${decimal(score.total, 1)} pts`;
}

// ---------- Main loop ----------

const FRAME_BUDGET_MS = 12;
let frameCount = 0;

/** Panels whose drawing failed once: logged a single time, then skipped quietly frame after frame. */
const failed = new Set<string>();

function report(panel: string, error: unknown): void {
  if (failed.has(panel)) return;
  failed.add(panel);
  console.error(`Darwin GP: o painel "${panel}" falhou e é pulado nos quadros em que falhar (aviso dado uma vez).`, error);
}

function frame(): void {
  // Re-armed first, so a failure further down costs one frame of one panel, never the training.
  requestAnimationFrame(frame);
  let simulated = 0;
  if (!paused) {
    const started = performance.now();
    let remaining = stepsPerFrame === 0 ? Infinity : stepsPerFrame;
    while (remaining-- > 0) {
      const record = trainer.step();
      simulated++;
      if (record) onGeneration(record);
      else telemetry.push(trainer.episode.leader());
      if (performance.now() - started > FRAME_BUDGET_MS) break;
    }
  }

  const leader = trainer.episode.leader();
  try {
    if (view === 'map') {
      renderer.draw(trainer.episode, cfg, simulated);
    } else {
      renderer3d?.draw(trainer.episode, cfg, simulated, view);
      if (view !== 'aerial') minimap.draw(trainer.track, trainer.episode, leader);
    }
  } catch (error) {
    report('vista', error);
  }
  try {
    telemetry.draw(trainer.track, leader);
  } catch (error) {
    report('telemetria', error);
  }
  try {
    networkView.draw(leader, trainer.episode.shape);
  } catch (error) {
    report('rede', error);
  }
  if (frameCount++ % 6 === 0) refreshReadouts();
}

historyChart.draw(trainer.history);
window.addEventListener('resize', () => historyChart.draw(trainer.history));
requestAnimationFrame(frame);
