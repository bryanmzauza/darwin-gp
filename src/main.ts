import { CHAMPIONS } from './core/champions';
import { defaultConfig } from './core/config';
import { ghostPose, type GhostPose } from './core/ghost';
import { createRng } from './core/rng';
import { inputKeys, isOut, scoreCar, type Car, type Episode } from './core/simulation';
import type { Track } from './core/track';
import { circuits, DEFAULT_TRACK_ID, generateTrack, trackById } from './core/tracks';
import { Trainer, type GenerationRecord } from './core/trainer';
import { algorithms, type AlgorithmId } from './evolution';
import { decimal, formatLap, liveryColors } from './ui/canvas';
import { pickChampion, type ChampionPick } from './ui/championChoice';
import { CircuitPanel } from './ui/circuitPanel';
import { CrashMarks } from './ui/crashMarks';
import { resolveFocus, type Followed } from './ui/focus';
import { GhostKeeper, type ShownGhost } from './ui/ghostKeeper';
import { Renderer3D, type Camera3D } from './ui/gl/renderer3d';
import { applyDom, getLang, initLang, inputHelp, inputLabel, onLangChange, setLang, t, trackName, type TextKey } from './ui/i18n';
import { Minimap } from './ui/minimap';
import { HistoryChart } from './ui/historyChart';
import type { MapExtras } from './ui/mapMarks';
import { NetworkView } from './ui/networkView';
import { PilotsController, type Lineage } from './ui/pilotsController';
import { PilotsPanel } from './ui/pilotsPanel';
import { pilotGenome, PilotStore, type SavedPilot } from './ui/pilotStore';
import { RankingClient, rankingApiBase } from './ui/rankingApi';
import { RankingPanel } from './ui/rankingPanel';
import { TrackRenderer } from './ui/renderer';
import { shortcutFor } from './ui/shortcuts';
import { Sparkline } from './ui/sparkline';
import { readItem, writeItem } from './ui/storage';
import { Telemetry } from './ui/telemetry';
import { TimeChecks } from './ui/timeChecks';
import { Toasts } from './ui/toasts';
import { pickSeed } from './ui/urlSeed';
import { WATCH_MAX_STEPS, WatchRun } from './ui/watchMode';

const cfg = defaultConfig;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

/** Scrolls the page to `element`: smoothly, or in one jump for a visitor who asked for less motion. */
function scrollToSight(element: HTMLElement, block: ScrollLogicalPosition): void {
  element.scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth', block });
}

// The language comes first: everything below writes its text through the dictionary.
initLang();
applyDom(document);

// ---------- Starting state, reproducible through the URL: ?seed=7&track=monza&algo=es&view=tv&speed=max&lang=en ----------

const params = new URLSearchParams(location.search);
const { seed, drawn } = pickSeed(params.get('seed'), Math.random);
if (drawn) {
  // The drawn seed goes into the link, so that copying the address reproduces this training.
  const url = new URL(location.href);
  url.searchParams.set('seed', String(seed));
  try {
    history.replaceState(history.state, '', url);
  } catch {
    // A frame with an opaque origin refuses to change its address: the training goes on with the
    // drawn seed all the same, only the link does not show it.
  }
}
const requestedAlgorithm = params.get('algo');
const startAlgorithm: AlgorithmId = algorithms.some((a) => a.id === requestedAlgorithm)
  ? (requestedAlgorithm as AlgorithmId)
  : 'genetic';
const tracks: Track[] = circuits.map((c) => trackById(c.id));

/** A circuit id or a procedural `seed-<n>`; anything else falls back to the default circuit. */
function requestedTrack(id: string | null): Track {
  if (id) {
    const known = tracks.find((candidate) => candidate.id === id);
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
const networkCanvas = $<HTMLCanvasElement>('network');
const networkView = new NetworkView(networkCanvas, cfg);
const historyChart = new HistoryChart($<HTMLCanvasElement>('history'));
const sparkline = new Sparkline($<HTMLCanvasElement>('sparkline'));
const toasts = new Toasts($('toasts'));
/** Where cars left the track in the last generations on this circuit, for both maps. */
const crashMarks = new CrashMarks();
/** The fastest lap so far on this circuit, driven again beside the car in focus. */
const ghostKeeper = new GhostKeeper();
renderer.setTrack(trainer.track);
renderer3d?.setTrack(trainer.track);

let paused = false;
/** Set when the GPU takes the WebGL context away: from then on the page is 2D only. */
let glLost = false;
const speeds = [
  { id: '1', steps: 1 },
  { id: '4', steps: 4 },
  { id: '16', steps: 16 },
  { id: 'max', steps: 0 },
];
const speedLabel = (speed: (typeof speeds)[number]) => (speed.steps === 0 ? t('speed.max') : `${speed.id}×`);
/** Physics steps per frame; 0 means "as many as fit in the frame". */
let stepsPerFrame = speeds.find((s) => s.id === params.get('speed'))?.steps ?? 4;
let milestones = { halfLap: false, firstLap: false, fullRace: false, lapRecord: Infinity };

// ---------- Log ----------

/**
 * A parameter given as a function is read when the entry is drawn, so a name that has a
 * translation (an algorithm, a circuit) follows the page's language.
 */
type LogParams = Record<string, string | number | (() => string)>;
/** Entries are kept as text keys, not text, so that the log can be redrawn in another language. */
interface LogEntry {
  key: TextKey;
  params: LogParams;
  generation: number;
}

const LOG_SIZE = 9;
const logList = $<HTMLOListElement>('log');
/** Newest first. */
const logEntries: LogEntry[] = [];

function renderLog(): void {
  if (logEntries.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'empty';
    empty.textContent = t('log.empty');
    logList.replaceChildren(empty);
    return;
  }
  logList.replaceChildren(
    ...logEntries.map(({ key, params, generation }) => {
      const values = Object.fromEntries(Object.entries(params).map(([name, value]) => [name, typeof value === 'function' ? value() : value]));
      const item = document.createElement('li');
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = t('log.when', { n: generation });
      const what = document.createElement('span');
      what.textContent = t(key, values);
      item.append(when, what);
      return item;
    }),
  );
}

function log(key: TextKey, params: LogParams = {}, generation = trainer.generation): void {
  logEntries.unshift({ key, params, generation });
  if (logEntries.length > LOG_SIZE) logEntries.length = LOG_SIZE;
  renderLog();
}

/** A training milestone: an entry in the log, and a toast over the view, where it is seen at once. */
function milestone(key: TextKey, params: Record<string, string | number>, generation: number): void {
  log(key, params, generation);
  // The log's sentence goes on after "Gen. 40: ", so it starts in lower case there.
  const text = t(key, params);
  toasts.show(t('toast', { n: generation, text: text.charAt(0).toLowerCase() + text.slice(1) }));
}

function clearLog(): void {
  logEntries.length = 0;
  renderLog();
  milestones = { halfLap: false, firstLap: false, fullRace: false, lapRecord: Infinity };
}

function onGeneration(record: GenerationRecord): void {
  if (!milestones.halfLap && record.bestLaps >= 0.5) {
    milestones.halfLap = true;
    if (record.bestLaps < 1) milestone('log.halfLap', {}, record.generation);
  }
  if (!milestones.firstLap && record.bestLaps >= 1) {
    milestones.firstLap = true;
    milestone('log.firstLap', {}, record.generation);
  }
  if (!milestones.fullRace && record.finished) {
    milestones.fullRace = true;
    milestone('log.fullRace', { laps: cfg.targetLaps }, record.generation);
  }
  if (record.bestLapTime !== null && record.bestLapTime < milestones.lapRecord * 0.97) {
    if (milestones.lapRecord < Infinity) milestone('log.lapRecord', { time: formatLap(record.bestLapTime) }, record.generation);
    milestones.lapRecord = record.bestLapTime;
  }
  telemetry.clear();
  historyChart.draw(trainer.history);
  sparkline.draw(trainer.history);
  // The generation may have crowned a new champion, or the first one.
  pilotsController.refreshSaveState();
}

// ---------- Controls ----------

const algorithmBox = $<HTMLDivElement>('algorithms');
const algorithmHint = $<HTMLParagraphElement>('algorithm-hint');

function refreshAlgorithms(): void {
  for (const button of algorithmBox.querySelectorAll('button')) {
    const id = button.dataset.id as AlgorithmId;
    button.textContent = t(`algo.${id}`);
    button.setAttribute('aria-pressed', String(id === trainer.algorithm));
  }
  algorithmHint.textContent = t(`algo.${trainer.algorithm}.hint`);
}

for (const algorithm of algorithms) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.id = algorithm.id;
  button.addEventListener('click', () => {
    // A click on the algorithms is about the training, the one already chosen included: the
    // training comes back on screen.
    stopWatching();
    if (algorithm.id === trainer.algorithm) return;
    trainer.setAlgorithm(algorithm.id);
    telemetry.clear();
    log('log.algorithm', { name: () => t(`algo.${algorithm.id}`) });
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
const watchChampionButton = $<HTMLButtonElement>('watch-champion');

/** The champion that ships for the circuit on screen: its own on a real circuit, the universal driver on a drawn track. */
function championOnScreen(): ChampionPick | null {
  return pickChampion(trainer.track, CHAMPIONS, cfg);
}

/** The circuit card and the champion's button, for the circuit on screen and `champion`, the one that ships for it. */
function showCircuit(champion: ChampionPick | null): void {
  circuitPanel.show(tracks, trainer.track, champion);
  // The key travels with the circuit, so a language switch keeps the right words on the button.
  const key: TextKey = trainer.track.info ? 'circuit.watchChampion' : 'circuit.watchUniversal';
  watchChampionButton.dataset.i18n = key;
  watchChampionButton.textContent = t(key);
  watchChampionButton.hidden = !champion;
}

function changeTrack(track: Track): void {
  moveOn();
  trainer.setTrack(track);
  const champion = championOnScreen();
  // A watched driver goes along, from the line: it always races on the circuit on screen. A
  // champion belongs to its circuit, though: the new circuit's own takes its place, from the line,
  // and the training comes back where none ships.
  if (watchedKind !== 'champion') watching?.setTrack(track);
  else if (champion) watchGenome(champion.genome, watchedName());
  else stopWatching();
  renderer.setTrack(track);
  if (!glLost) renderer3d?.setTrack(track);
  telemetry.clear();
  crashMarks.clear();
  ghostKeeper.clear();
  const learned = trainer.history.length > 0;
  milestones = { halfLap: false, firstLap: false, fullRace: false, lapRecord: Infinity };
  log(learned ? 'log.trackLearned' : 'log.track', { name: () => trackName(track) });
  showCircuit(champion);
  // A new circuit has no champion yet: nothing to save until a generation ends there.
  pilotsController.refreshSaveState();
}

$('new-track').addEventListener('click', () => {
  const track = generateTrack(1 + Math.floor(Math.random() * 9999));
  if (!tracks.some((known) => known.id === track.id)) tracks.push(track);
  changeTrack(track);
});
watchChampionButton.addEventListener('click', watchChampion);
showCircuit(championOnScreen());

const population = $<HTMLSelectElement>('population');
// Some browsers restore a form control's value on reload; the trainer is what decides.
population.value = String(trainer.popSize);

/** Clears what the last training left on screen, once the training has started over. */
function clearTraining(): void {
  telemetry.clear();
  // The generations count from 1 again, so old marks would come back with the wrong age. The lap
  // record starts over too, and the ghost goes with it.
  crashMarks.clear();
  ghostKeeper.clear();
  clearLog();
  historyChart.draw(trainer.history);
  sparkline.draw(trainer.history);
  pilotsController.refreshSaveState();
}

function restart(): void {
  // Starting over changes the training: the training comes back on screen.
  stopWatching();
  trainer.reset(Number(population.value));
  pilotsController.startedFresh();
  clearTraining();
}

/**
 * Starts the training over from a driver's brain, saved or ranked: it races in generation 1, the
 * algorithm builds on it, and the drivers saved from then on descend from `ancestor`.
 */
function restartFrom(genome: Float32Array, ancestor: Lineage): void {
  stopWatching();
  trainer.restartFrom([genome]);
  clearTraining();
  // After the log is cleared: this is the new training's first entry.
  log('log.trainFrom', { name: ancestor.name });
  pilotsController.startedFrom(ancestor);
  // Below 1200 px the lists of drivers lie far under the view: the view, where the new training
  // races, comes into sight.
  if (narrow.matches) scrollToSight(trackWrap, 'nearest');
}

/** Starts the training over from a saved driver. */
function trainFrom(pilot: SavedPilot): void {
  const genome = pilotGenome(pilot, cfg);
  if (!genome) return;
  // A driver sent already is declared to the ranking as the ancestor of what this training sends.
  restartFrom(genome, { id: pilot.id, name: pilot.name, rankingId: pilot.ranking?.id });
}

population.addEventListener('change', restart);
$('reset').addEventListener('click', restart);

const pauseButton = $<HTMLButtonElement>('pause');
pauseButton.addEventListener('click', () => {
  paused = !paused;
  // The keys travel with the state, so a language switch keeps the right words on the button.
  const key: TextKey = paused ? 'controls.resume' : 'controls.pause';
  const titleKey: TextKey = paused ? 'controls.resumeTitle' : 'controls.pauseTitle';
  pauseButton.dataset.i18n = key;
  pauseButton.dataset.i18nTitle = titleKey;
  pauseButton.textContent = t(key);
  pauseButton.title = t(titleKey);
});

const speedBox = $<HTMLDivElement>('speeds');
const speedButtons = speeds.map((speed) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = speedLabel(speed);
  button.setAttribute('aria-pressed', String(speed.steps === stepsPerFrame));
  button.addEventListener('click', () => {
    stepsPerFrame = speed.steps;
    for (const other of speedBox.querySelectorAll('button')) other.setAttribute('aria-pressed', String(other === button));
  });
  speedBox.append(button);
  return { speed, button };
});

type View = Camera3D | 'map';
const views: Array<{ id: View; key: TextKey }> = [
  { id: 'chase', key: 'view.chase' },
  { id: 'tv', key: 'view.tv' },
  { id: 'onboard', key: 'view.onboard' },
  { id: 'aerial', key: 'view.aerial' },
  { id: 'map', key: 'view.map' },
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

/** A camera button's name, and the hint with its key: "Chase (1)". */
function labelView(button: HTMLButtonElement, index: number): void {
  const name = t(views[index].key);
  button.textContent = name;
  button.title = `${name} (${index + 1})`;
}

// A camera's key is its place in `views`, not among the buttons: without WebGL the map is alone and still 5.
for (const [index, option] of views.entries()) {
  if (!renderer3d && option.id !== 'map') continue;
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.id = option.id;
  button.setAttribute('aria-keyshortcuts', String(index + 1));
  labelView(button, index);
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
  log('log.glLost');
});

// ---------- The car in focus: the leader, a car picked in the timing tower, or a saved driver ----------

/** The car picked in the timing tower; it is dropped when its generation ends. */
let followed: Followed | null = null;
/** The driver racing alone on screen in the training's place; the training waits meanwhile. */
let watching: WatchRun | null = null;
/**
 * Whose `watching` is: a saved driver, the champion that ships for the circuit on screen, or a
 * driver of the online ranking; null while nobody is watched.
 */
let watchedKind: 'saved' | 'champion' | 'ranking' | null = null;
/**
 * Counts the changes of what the screen runs: a driver put on it, another circuit, the training
 * brought back, given another algorithm or started over (all of which go through stopWatching), a
 * click on a ranked row. A ranked driver's brain comes from the server up to seconds after its
 * click: an answer that finds the count moved is dropped, so that it never undoes what the visitor
 * did meanwhile.
 */
let screenTurn = 0;
/** The turn of the ranked driver being asked for, while the ranking says so; null otherwise. */
let rankedPending: number | null = null;

/** What the screen runs changes: a ranked driver still on its way no longer acts, and the ranking stops saying it is coming. */
function moveOn(): void {
  screenTurn++;
  if (rankedPending === null) return;
  rankedPending = null;
  rankingPanel.say(null);
}
const watchBanner = $('watch-banner');
const watchLabel = $('watch-label');
const followBadge = $<HTMLButtonElement>('follow-badge');
const scoreHeading = $<HTMLHeadingElement>('score-heading');
const brainPanel = $('brain');
const dashPanel = $('dash');

/** Follows a car of the generation on track; null goes back to the leader. */
function follow(carId: number | null): void {
  // Esc with the leader already in focus must not wipe its traces or jolt the camera.
  if (carId === null && !followed) return;
  // Only a car that races in this generation: any other id would leave a badge naming no car.
  if (carId !== null && !trainer.episode.cars.some((car) => car.id === carId)) return;
  followed = carId === null ? null : { episode: trainer.episode, carId };
  // The traces on screen belong to the car that had the focus. The camera cuts to the new car
  // instead of sweeping across the circuit to it.
  telemetry.clear();
  renderer3d?.resetCamera();
  showFocus();
  refreshReadouts();
}

/** Id of the followed car, or -1 while the focus is on the leader. */
function followedId(): number {
  return followed && followed.episode === trainer.episode ? followed.carId : -1;
}

/** The race on screen: the watched driver's, or the training's. */
function shownEpisode(): Episode {
  return watching?.episode ?? trainer.episode;
}

/**
 * The car the view and the panels show. A new generation, circuit, algorithm or population
 * starts a new episode, and a followed car does not outlive its own: back to the leader then.
 */
function focusCar(): Car {
  // A watched driver races alone, as car 0 of its own race.
  if (watching) return watching.episode.cars[0];
  if (followed && followed.episode !== trainer.episode) follow(null);
  return resolveFocus(trainer.episode, followed);
}

/**
 * The watched driver's name. A champion is named for the circuit on screen, in the page's language
 * now; a saved or ranked driver keeps the name it had when the watching began.
 */
function watchedName(): string {
  if (watchedKind === 'champion') return trainer.track.info ? t('champion.name', { track: trackName(trainer.track) }) : t('champion.universal');
  return watching?.label ?? '';
}

/** Whose brain the network shows: the leader's, a followed car's, a saved driver's, a champion's or a ranked driver's. */
function networkTitle(): TextKey {
  if (watchedKind === 'champion') return trainer.track.info ? 'net.titleChampion' : 'net.titleUniversal';
  if (watchedKind === 'ranking') return 'net.titleRanking';
  if (watching) return 'net.titleWatched';
  return followed ? 'net.titleFollowed' : 'net.title';
}

/**
 * The texts that name the car in focus: the banner of a watched driver, the follow badge, the
 * points heading, and the accessible names of the network and the telemetry. They carry the car's
 * number or the driver's name, so `applyDom` cannot fill them.
 */
function showFocus(): void {
  const n = followed ? followed.carId + 1 : 0;
  // A saved driver's name comes from storage, a ranked one's from the server: it only ever goes in as text.
  const name = watchedName();
  watchBanner.hidden = !watching;
  watchLabel.textContent = watching ? t('watch.banner', { name }) : '';
  // Nothing is followed while a driver is watched: the badge stays hidden.
  const badge = followed !== null && !watching;
  followBadge.hidden = !badge;
  followBadge.textContent = badge ? t('follow.badge', { n }) : '';
  const [score, brain, dash]: TextKey[] = watching
    ? ['score.headingWatched', 'brain.ariaWatched', 'dash.ariaWatched']
    : followed
      ? ['score.headingFollowed', 'brain.ariaFollowed', 'dash.ariaFollowed']
      : ['score.heading', 'brain.aria', 'dash.aria'];
  scoreHeading.textContent = t(score, { n, name });
  brainPanel.setAttribute('aria-label', t(brain, { n, name }));
  dashPanel.setAttribute('aria-label', t(dash, { n, name }));
}

/** Puts `genome` alone on the circuit on screen, from the line; the training waits where it is. */
function watchGenome(genome: Float32Array, label: string): void {
  moveOn();
  follow(null);
  watching = new WatchRun(genome, label, trainer.track, cfg);
  // The traces on screen were another car's, and the camera cuts to this one.
  telemetry.clear();
  renderer3d?.resetCamera();
  showFocus();
  resetTower();
  refreshReadouts();
}

/** Puts a saved driver alone on the circuit on screen, from the line; the training waits where it is. */
function startWatching(pilot: SavedPilot): void {
  const genome = pilotGenome(pilot, cfg);
  if (!genome) return;
  watchedKind = 'saved';
  watchGenome(genome, pilot.name);
  // Below 1200 px the list of drivers lies far under the view: the view comes into sight.
  if (narrow.matches) scrollToSight(trackWrap, 'nearest');
}

/** Puts the champion that ships for the circuit on screen alone on it, the way a saved driver is watched. */
function watchChampion(): void {
  const champion = championOnScreen();
  if (!champion) return;
  watchedKind = 'champion';
  watchGenome(champion.genome, watchedName());
  // Below 1200 px the circuit card lies under the view: the view comes into sight.
  if (narrow.matches) scrollToSight(trackWrap, 'nearest');
}

/** Back to the training, where it was left. */
function stopWatching(): void {
  // Before the check: with nothing watched, a click that brings the training back (an algorithm, a
  // start over) still drops a ranked driver on its way.
  moveOn();
  if (!watching) return;
  watching = null;
  watchedKind = null;
  telemetry.clear();
  renderer3d?.resetCamera();
  showFocus();
  resetTower();
  refreshReadouts();
}

followBadge.addEventListener('click', () => follow(null));
$('watch-back').addEventListener('click', stopWatching);
showFocus();

// ---------- Read-outs ----------

const statGeneration = $('stat-generation');
const statRunning = $('stat-running');
const statLap = $('stat-lap');
const statRecord = $('stat-record');
const tower = $<HTMLOListElement>('tower');
const scoreBox = $<HTMLDListElement>('score');

// The header's record line stands for the full chart: a click takes the reader there.
$('spark').addEventListener('click', () => scrollToSight($('history-section'), 'start'));

const TOWER_ROWS = 6;
const towerCells = Array.from({ length: TOWER_ROWS }, (_, row) => {
  const item = document.createElement('li');
  // A row is a button: it follows the car shown in it, or goes back to the leader when that car
  // is the one followed already.
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tower-row';
  button.setAttribute('aria-pressed', 'false');
  const cells = ['pos', 'livery', 'car', 'state', 'gap'].map((name) => {
    const cell = document.createElement('span');
    cell.className = name;
    button.append(cell);
    return cell;
  });
  cells[0].textContent = String(row + 1);
  item.append(button);
  tower.append(item);
  const entry = { item, button, livery: cells[1], car: cells[2], state: cells[3], gap: cells[4], id: -1 };
  button.addEventListener('click', () => {
    // A watched driver races alone: there is no other car to follow.
    if (watching) return;
    if (entry.id === followedId()) {
      follow(null);
      return;
    }
    follow(entry.id);
    // Below 1200 px the tower lies far under the view, where the camera has just cut to this car:
    // the view comes into sight. Going back to the leader leaves the page where it is.
    if (narrow.matches && followedId() === entry.id) scrollToSight(trackWrap, 'nearest');
  });
  return entry;
});

/**
 * Every row writes its car again on the next read-out: a watched driver and the training's first
 * car are both car 0, and the row of one would keep the other's name or number.
 */
function resetTower(): void {
  tower.classList.toggle('watched', watching !== null);
  for (const row of towerCells) row.id = -1;
}

const scoreTerms: TextKey[] = ['score.progress', 'score.pace', 'score.penalty', 'score.total'];
const scoreCells = scoreTerms.map((key, i) => {
  const term = document.createElement('dt');
  // Filled by applyDom, now and on every language switch.
  term.dataset.i18n = key;
  const value = document.createElement('dd');
  if (i === 3) {
    term.className = 'total';
    value.className = 'total';
  }
  scoreBox.append(term, value);
  return value;
});
applyDom(scoreBox);

function refreshReadouts(): void {
  const focus = focusCar();
  const picked = followedId();
  // The header and the circuit card stay the training's while a driver is watched; the tower and
  // the points show the race on screen.
  const training = trainer.episode;
  const episode = shownEpisode();
  const leader = episode.leader();

  statGeneration.textContent = String(trainer.generation);
  statRunning.textContent = t('stat.runningValue', { n: training.running, total: training.cars.length });
  let lap = trainer.bestLapTime ?? Infinity;
  for (const car of training.cars) lap = Math.min(lap, car.bestLap);
  statLap.textContent = lap < Infinity ? formatLap(lap) : t('stat.noLap');
  // Rounded, not toFixed: a record a hair below zero would read "-0 pts".
  statRecord.textContent = `${Math.round(trainer.champion?.fitness ?? 0)} pts`;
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
    row.item.classList.toggle('followed', car.id === picked);
    row.button.setAttribute('aria-pressed', String(car.id === picked));
    row.item.classList.toggle('out', out(car) === 1);
    if (row.id !== car.id) {
      row.id = car.id;
      const livery = liveryColors(car.id);
      row.livery.style.background = `linear-gradient(${livery.primary} 62%, ${livery.secondary} 62%)`;
      // A watched driver goes by its name, the training's cars by their number.
      row.car.textContent = watching ? watchedName() : t('tower.car', { n: car.id + 1 });
    }
    row.state.textContent = t(`status.${car.status}`);
    if (i === 0) row.gap.textContent = t('tower.laps', { n: decimal(distance / episode.track.length, 2) });
    else if (out(car)) row.gap.textContent = t('tower.outAt', { n: distance.toFixed(0) });
    else row.gap.textContent = `−${Math.max(0, ranked[0].progress - car.progress).toFixed(0)} m`;
  });

  const score = scoreCar(focus, episode.track, cfg);
  scoreCells[0].textContent = `+${decimal(score.progress, 1)}`;
  scoreCells[1].textContent = `+${decimal(score.pace, 1)}`;
  scoreCells[2].textContent = score.penalty > 0 ? `−${score.penalty.toFixed(0)}` : '0';
  scoreCells[3].textContent = `${decimal(score.total, 1)} pts`;
}

// ---------- Keyboard: 1-5 cameras, space pauses, F full screen, Esc back to the leader or the training ----------

const trackWrap = document.querySelector<HTMLElement>('.track-wrap')!;

// Embedded in a frame that does not allow it, or on a phone without the API: no F at all.
if (!document.fullscreenEnabled) {
  const keysHint = $<HTMLParagraphElement>('keys-hint');
  const key: TextKey = 'controls.keysNoFullscreen';
  keysHint.dataset.i18n = key;
  keysHint.textContent = t(key);
}

/**
 * Whether the browser shows `element` as focused from the keyboard (`:focus-visible`). A browser
 * too old to tell keeps the space bar for every focused button, as before.
 */
function focusVisible(element: Element): boolean {
  try {
    return element.matches(':focus-visible');
  } catch {
    return true;
  }
}

/**
 * Whether the keyboard took the focus where it is now, rather than a mouse click or a tap: a
 * clicked button stays focused, and the space bar would press it again instead of pausing. Read as
 * the focus arrives, because by the time a key is pressed the browser counts that very key, and
 * the element matches `:focus-visible` however the focus got there. A press of the mouse or a
 * finger clears it, also on the element that already has the focus.
 */
let focusFromKeyboard = true;
/**
 * The element that had the focus when the window lost it. Coming back to the window or the tab
 * gives it the focus again, and the browser then shows it as keyboard-focused whatever brought it
 * there: that `focusin` changes nothing. Only the first `focusin` after the window left is
 * compared, so the order of the window's `focus` and that `focusin` does not matter.
 */
let focusedOnLeave: EventTarget | null = null;
/** Set while the page itself gives the focus back to the control that had it. */
let refocusing = false;
window.addEventListener('blur', (event) => {
  if (event.target === window) focusedOnLeave = document.activeElement;
});
document.addEventListener(
  'pointerdown',
  () => {
    focusFromKeyboard = false;
  },
  true,
);
document.addEventListener('focusin', (event) => {
  if (refocusing) return;
  const returning = event.target === focusedOnLeave;
  focusedOnLeave = null;
  if (!returning) focusFromKeyboard = event.target instanceof Element && focusVisible(event.target);
});

/** Puts the view alone on the screen, or brings the page back. */
function toggleFullscreen(): void {
  if (!document.fullscreenEnabled) return;
  // A refusal (the browser decides) leaves the page as it was; there is nothing to undo.
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else trackWrap.requestFullscreen().catch(() => {});
}

// The circuit panel listens on the document too, and was set up earlier: an Esc that closed its
// list arrives here already marked as handled.
document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented) return;
  const target = event.target instanceof HTMLElement ? event.target : document.body;
  const modifiers = { ctrl: event.ctrlKey, alt: event.altKey, meta: event.metaKey };
  const shortcut = shortcutFor(event.key, target, modifiers, focusFromKeyboard);
  if (!shortcut) return;
  // Every repeat of a held space bar carries its own default action, a page down: each one is
  // stopped, not only the first press.
  if (shortcut.kind === 'pause') event.preventDefault();
  // A held key repeats: one camera change or one pause per press, not a flicker.
  if (event.repeat) return;
  switch (shortcut.kind) {
    case 'view':
      // Exactly a click on that camera's button; without WebGL only the map's exists.
      viewBox.querySelector<HTMLButtonElement>(`button[data-id="${views[shortcut.index].id}"]`)?.click();
      break;
    case 'pause':
      pauseButton.click();
      break;
    case 'fullscreen':
      toggleFullscreen();
      break;
    case 'unfollow':
      // From a watched driver back to the training; from a followed car back to the leader.
      if (watching) stopWatching();
      else follow(null);
      break;
  }
});

// ---------- First visit: what is on the page ----------

/** Set when the visitor closes the card. Without storage nothing is remembered, and the card comes back on every visit. */
const INTRO_SEEN = 'darwin-gp:intro-vista';
const intro = $('intro');
const introOpen = $<HTMLButtonElement>('intro-open');

intro.hidden = readItem(INTRO_SEEN) === '1';
$('intro-done').addEventListener('click', () => {
  // The button that had the focus disappears with the card: the masthead's link, which brings the
  // card back, takes it over.
  const hadFocus = intro.contains(document.activeElement);
  intro.hidden = true;
  writeItem(INTRO_SEEN, '1');
  if (hadFocus) introOpen.focus({ preventScroll: true });
});
introOpen.addEventListener('click', () => {
  intro.hidden = false;
  scrollToSight(intro, 'start');
  intro.focus({ preventScroll: true });
});

// ---------- Network tips: what each input measures and how to read it ----------

const brainTip = $('brain-tip');
const networkInputs = inputKeys(cfg);
/** The input whose tip is open, and the point it was asked for in canvas pixels; null while closed. */
let tip: { index: number; x: number; y: number } | null = null;

function hideTip(): void {
  tip = null;
  brainTip.hidden = true;
  networkCanvas.style.cursor = '';
}

/** Opens the tip of input `index` beside (`x`, `y`), or moves it there; no input (null) closes it. */
function showTip(index: number | null, x: number, y: number): void {
  const key = index === null ? undefined : networkInputs[index];
  // A network folded away on a phone has no rows on screen to explain.
  if (index === null || !key || networkCanvas.hidden) {
    hideTip();
    return;
  }
  if (tip?.index !== index) {
    const label = document.createElement('strong');
    label.textContent = inputLabel(key);
    brainTip.replaceChildren(label, `: ${inputHelp(key)}`);
    brainTip.hidden = false;
  }
  tip = { index, x, y };
  networkCanvas.style.cursor = 'help';
  // Below and right of the pointer, but never past the panel's edges: at 390 px a tip that
  // overflowed the panel would scroll the whole page sideways.
  const width = networkCanvas.clientWidth;
  const height = networkCanvas.clientHeight;
  const left = Math.max(4, Math.min(x + 14, width - brainTip.offsetWidth - 4));
  const below = y + 16;
  const top = below + brainTip.offsetHeight <= height - 4 ? below : Math.max(4, y - brainTip.offsetHeight - 10);
  // The tip is placed in the panel, the point is on the canvas: on a phone the fold button sits
  // above the canvas, inside the panel.
  brainTip.style.left = `${networkCanvas.offsetLeft + left}px`;
  brainTip.style.top = `${networkCanvas.offsetTop + top}px`;
}

/** Writes an open tip again, in the page's language now. */
function refreshTip(): void {
  if (!tip) return;
  const { index, x, y } = tip;
  tip = null;
  showTip(index, x, y);
}

/** Where an event happened on the network canvas, in its CSS pixels. */
function onNetwork(event: MouseEvent): { x: number; y: number } {
  const box = networkCanvas.getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
}

// A mouse or a pen shows the tip of the row it is over. A finger only moves to scroll the page, so
// touch opens tips with a tap instead (the click below), and its leaving the canvas means nothing.
networkCanvas.addEventListener('pointermove', (event) => {
  if (event.pointerType === 'touch') return;
  const { x, y } = onNetwork(event);
  showTip(networkView.inputAt(x, y), x, y);
});
networkCanvas.addEventListener('pointerleave', (event) => {
  if (event.pointerType !== 'touch') hideTip();
});
// A tap on a row opens its tip, or moves it there from another row; a tap off the rows closes it.
networkCanvas.addEventListener('click', (event) => {
  const { x, y } = onNetwork(event);
  showTip(networkView.inputAt(x, y), x, y);
});
// A touch anywhere outside the canvas closes it too.
document.addEventListener('pointerdown', (event) => {
  if (tip && event.target !== networkCanvas) hideTip();
});
// A new size moves the rows: the tip would point at the wrong one.
window.addEventListener('resize', () => {
  if (tip) hideTip();
});

// ---------- Narrow screens: the controls right after the view, the network folded on a phone ----------

/**
 * Below 1200 px the pit wall falls under the whole stage, and what steers the training would come
 * after the network and the telemetry. These sections move up, right after the view, in this
 * order; a marker left in each one's place in the pit wall brings it back there.
 */
const narrow = matchMedia('(max-width: 1199.98px)');
const mobileControls = $('mobile-controls');
const movable = ['.circuit', '.algorithm', '.controls', '#intro'].map((selector) => {
  const section = document.querySelector<HTMLElement>(`.pitwall > ${selector}`)!;
  const marker = document.createComment(` ${selector} `);
  section.before(marker);
  return { section, marker };
});

function placeSections(): void {
  // A moved node loses the keyboard focus: the control that had it takes it back, the way it first
  // got it (a button clicked with the mouse must not turn into one reached with Tab).
  const focused = document.activeElement;
  for (const { section, marker } of movable) {
    if (narrow.matches) mobileControls.append(section);
    else marker.after(section);
  }
  if (focused instanceof HTMLElement && focused !== document.activeElement) {
    refocusing = true;
    focused.focus({ preventScroll: true });
    refocusing = false;
  }
}

narrow.addEventListener('change', placeSections);
placeSections();

/** On a phone the network starts folded: its canvas alone is taller than the view above it. */
const phone = matchMedia('(max-width: 639.98px)');
const brainToggle = $<HTMLButtonElement>('brain-toggle');
/** Folded: the canvas is hidden and the network is not drawn. */
let networkFolded = false;

function foldNetwork(folded: boolean): void {
  networkFolded = folded;
  networkCanvas.hidden = folded;
  brainToggle.setAttribute('aria-expanded', String(!folded));
  // The key travels with the state, so a language switch keeps the right words on the button.
  const key: TextKey = folded ? 'brain.show' : 'brain.hide';
  brainToggle.dataset.i18n = key;
  brainToggle.textContent = t(key);
  if (folded) hideTip();
}

brainToggle.addEventListener('click', () => foldNetwork(!networkFolded));
// Crossing the line decides: folded on the way down, open on the way up. On either side, the
// visitor's last choice stands.
phone.addEventListener('change', () => foldNetwork(phone.matches));
foldNetwork(phone.matches);

// ---------- Ghost car: the record lap, driven again by the car that set it ----------

/** Where the ghost is this frame, rewritten in place. */
const ghostAt: GhostPose = { x: 0, y: 0, z: 0, heading: 0, pitch: 0, roll: 0, steer: 0, vx: 0 };
const shownGhost: ShownGhost = { pose: ghostAt, carId: 0 };

/**
 * The ghost as it stands now, on the lap clock of the car in focus, so the two cross the line
 * together every lap. None while that car is out of the race or done, nor once its lap has run
 * longer than the record (the clock is not clamped: the ghost waits at the line, unseen).
 */
function ghostFor(focus: Car): ShownGhost | null {
  // The record lap is the training's: a watched driver races alone.
  if (watching) return null;
  const ghost = ghostKeeper.current(trainer.track.id);
  if (!ghost || focus.status !== 'running') return null;
  if (!ghostPose(ghost.lap, focus.time - focus.lapStart, ghostAt)) return null;
  shownGhost.carId = ghost.carId;
  return shownGhost;
}

// ---------- My drivers: the champion saved, its times checked on every circuit ----------

const pilotStore = new PilotStore();
/** A driver's times are checked a few milliseconds per frame, beside the training, never instead of it. */
const CHECK_BUDGET_MS = 4;
const timeChecks = new TimeChecks(cfg, {
  progress: (id, done, total) => pilotsPanel.progress(id, done, total),
  // A driver deleted meanwhile, here or in another tab, is not there to update: nothing happens.
  finished: (id, results) => {
    pilotStore.update(id, { results });
    pilotsPanel.render();
  },
});
const pilotsPanel: PilotsPanel = new PilotsPanel($('pilots'), pilotStore, timeChecks, cfg, {
  save: () => pilotsController.save(),
  changed: () => {
    pilotsController.listChanged();
    // A deleted driver is no longer the visitor's in the ranking.
    rankingPanel.refresh();
  },
  watch: startWatching,
  trainFrom,
  canSend: (pilot) => pilotsController.canSend(pilot),
  isSending: (id) => pilotsController.isSending(id),
  send: (id) => void sendPilot(id),
  renamed: (id, name) => void renamePilot(id, name),
});
/** The ranking server's address: set at build time, this machine's under the dev server, or none at all. */
const rankingBase = rankingApiBase(import.meta.env);
/** Without an address the page asks nothing of the network: no driver can be sent, and the ranking is unavailable. */
const rankingClient = rankingBase ? new RankingClient(rankingBase) : null;
const pilotsController: PilotsController = new PilotsController({
  store: pilotStore,
  checks: timeChecks,
  view: pilotsPanel,
  training: trainer,
  cfg,
  ranking: rankingClient,
  // Names are drawn apart from the training's random numbers: saving must not change the training a seed gives.
  nameRng: createRng(Math.floor(Math.random() * 2 ** 32)),
  now: () => new Date(),
  newId: () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8).padEnd(6, '0')}`,
});

// ---------- Ranking: the drivers every visitor sent, timed by the server ----------

/**
 * Asks the server for a ranked driver's brain and hands it to `run`, with the driver's name; the
 * ranking says the driver is coming meanwhile. When it does not come, or does not race in this
 * simulator, the ranking says so and nothing changes. When the visitor moved on before it came
 * (another ranked row, a driver watched, the training brought back or started over), it is dropped.
 */
async function withRanked(ref: { id: string; name: string }, run: (genome: Float32Array, name: string) => void): Promise<void> {
  if (!rankingClient) return;
  moveOn();
  const turn = screenTurn;
  rankedPending = turn;
  rankingPanel.say('ranking.fetching');
  const outcome = await rankingClient.pilot(ref.id);
  if (turn !== screenTurn) return;
  rankedPending = null;
  if (!outcome.ok) {
    rankingPanel.say('ranking.failedUnavailable');
    return;
  }
  const genome = pilotGenome(outcome.value, cfg);
  if (!genome) {
    rankingPanel.say('ranking.cannotRun');
    return;
  }
  rankingPanel.say(null);
  run(genome, outcome.value.name);
}

const rankingPanel: RankingPanel = new RankingPanel($('ranking'), rankingClient, {
  watch: (ref) =>
    void withRanked(ref, (genome, name) => {
      watchedKind = 'ranking';
      watchGenome(genome, name);
      // Below 1200 px the ranking lies far under the view: the view comes into sight.
      if (narrow.matches) scrollToSight(trackWrap, 'nearest');
    }),
  trainFrom: (ref) => {
    // The second click was asked for exactly when the champion was not saved at the first: one that
    // appears while the driver comes was never confirmed, and is not dropped without it.
    const confirmed = pilotsPanel.championUnsaved;
    void withRanked(ref, (genome, name) => {
      if (pilotsPanel.championUnsaved && !confirmed) {
        rankingPanel.say('ranking.championAppeared');
        return;
      }
      // Its ranking id is declared as the ancestor of every driver this training sends.
      restartFrom(genome, { id: `ranking:${ref.id}`, name, rankingId: ref.id });
    });
  },
  // The ones this browser sent: a copy of a brain ranked already (no token) is its first sender's.
  mine: () => new Set(pilotStore.list().flatMap((pilot) => (pilot.ranking?.token ? [pilot.ranking.id] : []))),
  championUnsaved: () => pilotsPanel.championUnsaved,
});

/** Sends a saved driver; once the ranking holds it, the ranking on screen is asked for again, to show it. */
async function sendPilot(id: string): Promise<void> {
  await pilotsController.send(id);
  if (pilotStore.list().some((pilot) => pilot.id === id && pilot.ranking)) void rankingPanel.load();
}

/** A driver renamed in My drivers: the ranking follows when it can, and the ranking on screen shows its name there. */
async function renamePilot(id: string, name: string): Promise<void> {
  const ranked = pilotStore.list().some((pilot) => pilot.id === id && pilot.ranking);
  await pilotsController.renamed(id, name);
  if (ranked) void rankingPanel.load();
}

// Another tab of the page saved, renamed or deleted a driver: the visitor's own in the ranking may differ too.
window.addEventListener('storage', (event) => {
  pilotsController.storageChanged(event.key);
  rankingPanel.refresh();
});

pilotsController.queueUnchecked();
pilotsPanel.render();
pilotsController.refreshSaveState();
void rankingPanel.load();

// ---------- Main loop ----------

const FRAME_BUDGET_MS = 12;
let frameCount = 0;

/** Panels whose drawing failed once: logged a single time, then skipped quietly frame after frame. */
const failed = new Set<string>();

function report(panel: string, error: unknown): void {
  if (failed.has(panel)) return;
  failed.add(panel);
  console.error(`Darwin GP: the ${panel} panel failed; it is skipped on every frame where it fails (reported once).`, error);
}

/**
 * The watched driver's steps for this frame, one at a time so that the telemetry records each: as
 * many as the speed asks, never more than WATCH_MAX_STEPS. Returns how many it drove.
 */
function stepWatched(run: WatchRun): number {
  const now = performance.now();
  const limit = Math.min(stepsPerFrame || WATCH_MAX_STEPS, WATCH_MAX_STEPS);
  let driven = 0;
  for (let i = 0; i < limit; i++) {
    const before = run.episode;
    const steps = run.advance(1, now);
    // A new race starts from the line: the traces of the last one end with it.
    if (run.episode !== before) telemetry.clear();
    // A finished race waits on screen for its restart: nothing more to drive this frame.
    if (steps === 0) break;
    driven += steps;
    const car = run.episode.cars[0];
    // As in the training, a car out of the race is not recorded: it stands still.
    if (!isOut(car)) telemetry.push(car);
  }
  return driven;
}

function frame(): void {
  // Re-armed first, so a failure further down costs one frame of one panel, never the training.
  requestAnimationFrame(frame);
  let simulated = 0;
  // A watched driver races in the training's place: the training waits where it is.
  if (!paused && watching) {
    simulated = stepWatched(watching);
  } else if (!paused) {
    const started = performance.now();
    let remaining = stepsPerFrame === 0 ? Infinity : stepsPerFrame;
    while (remaining-- > 0) {
      const before = trainer.episode;
      const lapRecord = trainer.bestLapTime;
      const record = trainer.step();
      simulated++;
      if (record) {
        // The step that ends a generation already starts the next one: its cars are in `before`.
        crashMarks.add(record.generation, before.cars);
        ghostKeeper.offerRecord(before, record.bestLapTime, lapRecord);
        onGeneration(record);
      } else {
        const focus = focusCar();
        // A car out of the race stands still: recording it would push the seconds before its
        // crash off the traces and leave flat lines in their place.
        if (!isOut(focus)) telemetry.push(focus);
      }
      if (performance.now() - started > FRAME_BUDGET_MS) break;
    }
  }
  // Saved drivers' times, paused or not: pausing stops the training, not the checks.
  if (timeChecks.pending > 0) {
    try {
      timeChecks.run(CHECK_BUDGET_MS, () => performance.now());
    } catch (error) {
      report('checks', error);
    }
  }

  const focus = focusCar();
  const shown = shownEpisode();
  // A new record is driven again here, off the simulation loop: at most once every two seconds,
  // and only when one is waiting. A failure there costs the ghost, never the rest of the frame.
  let ghost: ShownGhost | null = null;
  try {
    ghostKeeper.update(performance.now(), cfg);
    ghost = ghostFor(focus);
  } catch (error) {
    report('ghost', error);
  }
  // The crash marks are the training's, like the ghost: none beside a watched driver.
  const extras: MapExtras = { crashes: watching ? null : crashMarks, generation: trainer.generation, ghost: ghost?.pose ?? null };
  try {
    if (view === 'map') {
      renderer.draw(shown, cfg, simulated, focus, extras);
    } else {
      renderer3d?.draw(shown, cfg, simulated, view, focus, ghost);
      if (view !== 'aerial') minimap.draw(shown.track, shown, focus, extras);
    }
  } catch (error) {
    report('view', error);
  }
  try {
    telemetry.draw(shown.track, focus);
  } catch (error) {
    report('telemetry', error);
  }
  if (!networkFolded) {
    try {
      // A watched driver goes by its name here too, as in the tower and the banner.
      networkView.draw(focus, shown.shape, networkTitle(), watching ? watchedName() : undefined);
    } catch (error) {
      report('network', error);
    }
  }
  if (frameCount++ % 6 === 0) refreshReadouts();
}

// ---------- Language: switched live, without touching the training ----------

const langBox = $<HTMLDivElement>('lang');

function refreshLangButtons(): void {
  for (const button of langBox.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.lang === getLang()));
}

for (const button of langBox.querySelectorAll('button')) {
  button.addEventListener('click', () => {
    const lang = button.dataset.lang;
    if (lang === 'pt' || lang === 'en') setLang(lang);
  });
}
refreshLangButtons();

// The canvases that draw every frame (telemetry, maps) read the dictionary as they draw; the rest
// was built once and is rebuilt here.
onLangChange(() => {
  applyDom(document);
  refreshLangButtons();
  refreshAlgorithms();
  showFocus();
  for (const { speed, button } of speedButtons) button.textContent = speedLabel(speed);
  for (const button of viewBox.querySelectorAll('button')) {
    const index = views.findIndex((v) => v.id === button.dataset.id);
    if (index >= 0) labelView(button, index);
  }
  renderLog();
  circuitPanel.refresh();
  pilotsPanel.render();
  rankingPanel.refresh();
  networkView.relayout();
  refreshTip();
  historyChart.draw(trainer.history);
  sparkline.draw(trainer.history);
  // A tower row rewrites its car number only when another car moves into it: forget them all.
  for (const row of towerCells) row.id = -1;
  refreshReadouts();
});

historyChart.draw(trainer.history);
sparkline.draw(trainer.history);
// A browser zoom fires this too, and changes the pixel ratio both canvases are drawn at.
window.addEventListener('resize', () => {
  historyChart.draw(trainer.history);
  sparkline.draw(trainer.history);
});
requestAnimationFrame(frame);
