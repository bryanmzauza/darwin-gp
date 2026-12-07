import type { SimConfig } from '../core/config';
import { isOut, type Car, type Episode } from '../core/simulation';
import type { Track } from '../core/track';
import { colors, prepare } from './canvas';
import { drawArrow, drawCrashMarks, drawDrsLabels, drawGhostMark, drawStartLine, drsPath, type MapExtras, type ToScreen } from './mapMarks';

export type CameraMode = 'follow' | 'overview';

interface TrackPaths {
  road: Path2D;
  edges: Path2D;
  kerbs: Path2D;
  centre: Path2D;
  drs: Path2D;
}

function closedPath(xs: Float64Array, ys: Float64Array): Path2D {
  const path = new Path2D();
  path.moveTo(xs[0], ys[0]);
  for (let i = 1; i < xs.length; i++) path.lineTo(xs[i], ys[i]);
  path.closePath();
  return path;
}

function buildPaths(track: Track): TrackPaths {
  const left = closedPath(track.lx, track.ly);
  const right = closedPath(track.rx, track.ry);
  const road = new Path2D();
  road.addPath(left);
  road.addPath(right);
  const edges = new Path2D();
  edges.addPath(left);
  edges.addPath(right);

  // Kerbs on the inside of every real corner. Positive curvature turns right on screen.
  const kerbs = new Path2D();
  for (let i = 0; i < track.n; i++) {
    const j = (i + 1) % track.n;
    const k = track.curvature[i];
    if (Math.abs(k) < 1 / 110) continue;
    if (k > 0) {
      kerbs.moveTo(track.rx[i], track.ry[i]);
      kerbs.lineTo(track.rx[j], track.ry[j]);
    } else {
      kerbs.moveTo(track.lx[i], track.ly[i]);
      kerbs.lineTo(track.lx[j], track.ly[j]);
    }
  }
  return { road, edges, kerbs, centre: closedPath(track.cx, track.cy), drs: drsPath(track) };
}

/** The flat map view: the circuit from above, with a camera that follows the car in focus or shows the whole lap. */
export class TrackRenderer {
  mode: CameraMode = 'follow';
  private track: Track | null = null;
  private paths: TrackPaths | null = null;
  private camX = 0;
  private camY = 0;
  private camScale = 1;
  private settled = false;

  constructor(private readonly canvas: HTMLCanvasElement) {}

  setTrack(track: Track): void {
    this.track = track;
    this.paths = buildPaths(track);
    this.settled = false;
  }

  /**
   * @param steps physics steps simulated since the last frame; the camera catches up faster
   *              when the simulation is fast-forwarding, so the car in focus never leaves the picture.
   * @param focus the car drawn on top with its sensors: the leader, or a car picked in the timing tower.
   * @param extras what is drawn besides the race now running: where cars crashed lately, and the ghost.
   */
  draw(episode: Episode, cfg: SimConfig, steps: number, focus: Car, extras: MapExtras): void {
    const track = this.track;
    const paths = this.paths;
    if (!track || !paths) return;
    const { ctx, width, height, dpr } = prepare(this.canvas);

    // Camera target. The whole lap fits with a margin in pixels, so even a 7 km circuit keeps
    // clear of the edges and of the camera buttons.
    const margin = Math.min(48, Math.min(width, height) * 0.08);
    const fit = Math.min((width - 2 * margin) / (track.maxX - track.minX), (height - 2 * margin) / (track.maxY - track.minY));
    let targetX = (track.minX + track.maxX) / 2;
    let targetY = (track.minY + track.maxY) / 2;
    let targetScale = fit;
    if (this.mode === 'follow') {
      const lookAhead = focus.speed * 0.5;
      targetX = focus.x + Math.cos(focus.heading) * lookAhead;
      targetY = focus.y + Math.sin(focus.heading) * lookAhead;
      targetScale = Math.max(fit, Math.min(width, height) / 150);
    }
    if (!this.settled) {
      this.camX = targetX;
      this.camY = targetY;
      this.camScale = targetScale;
      this.settled = true;
    } else {
      const follow = 1 - 0.91 ** Math.max(1, Math.min(steps, 40));
      this.camX += (targetX - this.camX) * follow;
      this.camY += (targetY - this.camY) * follow;
      this.camScale += (targetScale - this.camScale) * 0.06;
    }
    const scale = this.camScale;

    ctx.fillStyle = colors.grass;
    ctx.fillRect(0, 0, width, height);

    // World space: one unit = one metre.
    ctx.setTransform(
      scale * dpr,
      0,
      0,
      scale * dpr,
      (width / 2 - this.camX * scale) * dpr,
      (height / 2 - this.camY * scale) * dpr,
    );
    ctx.lineJoin = 'round';
    ctx.lineCap = 'butt';

    // Mown-grass squares: with a plain background a following camera shows no sense of speed.
    const tile = 30;
    const viewLeft = this.camX - width / 2 / scale;
    const viewTop = this.camY - height / 2 / scale;
    const viewRight = this.camX + width / 2 / scale;
    const viewBottom = this.camY + height / 2 / scale;
    ctx.fillStyle = 'rgba(27, 31, 36, 0.032)';
    for (let gx = Math.floor(viewLeft / tile); gx * tile < viewRight; gx++) {
      for (let gy = Math.floor(viewTop / tile); gy * tile < viewBottom; gy++) {
        if ((gx + gy) & 1) ctx.fillRect(gx * tile, gy * tile, tile, tile);
      }
    }

    // Sizes below are in metres; `px` converts pixels, so the road never thins out to nothing
    // on a long circuit seen whole, and the fine detail only shows when it can be seen.
    const px = 1 / scale;
    const detailed = scale > 1.2;
    ctx.fillStyle = colors.asphalt;
    ctx.fill(paths.road, 'evenodd');
    if (2 * track.halfWidth < 5 * px) {
      ctx.lineWidth = 5 * px;
      ctx.strokeStyle = colors.asphalt;
      ctx.stroke(paths.centre);
    }

    if (detailed) {
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = colors.paper;
      ctx.stroke(paths.kerbs);
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = colors.kerb;
      ctx.stroke(paths.kerbs);
      ctx.setLineDash([]);

      ctx.lineWidth = 0.45;
      ctx.strokeStyle = 'rgba(244, 245, 240, 0.85)';
      ctx.stroke(paths.edges);

      ctx.lineWidth = 0.25;
      ctx.setLineDash([4, 8]);
      ctx.strokeStyle = 'rgba(244, 245, 240, 0.22)';
      ctx.stroke(paths.centre);
      ctx.setLineDash([]);
    }

    // DRS zones: a green band down the middle of the road.
    ctx.lineWidth = Math.max(track.halfWidth * 0.8, 2.5 * px);
    ctx.strokeStyle = 'rgba(95, 208, 142, 0.8)';
    ctx.stroke(paths.drs);

    // Start/finish line, chequered, when the road is wide enough to paint it on.
    if (detailed) {
      const squares = 8;
      const w = (2 * track.halfWidth) / squares;
      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < squares; col++) {
          ctx.fillStyle = (row + col) & 1 ? colors.paper : colors.ink;
          const lat = track.halfWidth - (col + 0.5) * w;
          const along = (row - 0.5) * w;
          const x = track.cx[0] + track.ty[0] * lat + track.tx[0] * along;
          const y = track.cy[0] - track.tx[0] * lat + track.ty[0] * along;
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(Math.atan2(track.ty[0], track.tx[0]));
          ctx.fillRect(-w / 2, -w / 2, w, w);
          ctx.restore();
        }
      }
    }

    // Where cars went off in the last generations, then in this one, then the cars still racing,
    // then the car in focus on top. The old marks keep a size in pixels, like the dots of the cars.
    drawCrashMarks(ctx, extras, 3 * px);
    for (const car of episode.cars) {
      if (car.status === 'crashed' || car.status === 'spun') this.drawWreck(ctx, car);
      else if (car.status === 'stalled') this.drawParked(ctx, car, cfg);
    }
    // Cars: to scale up close; from far away, dots that stay a few pixels across.
    const small = cfg.carLength * scale < 7;
    for (const car of episode.cars) {
      if (car !== focus && !isOut(car)) {
        if (small) this.drawDot(ctx, car, 2.4 * px, 'rgba(244, 245, 240, 0.9)', null, px);
        else this.drawCar(ctx, car, cfg, 'rgba(244, 245, 240, 0.82)', null);
      }
    }
    // The ghost as a ring a few pixels across at any zoom, under the car in focus.
    if (extras.ghost) drawGhostMark(ctx, extras.ghost, 4.5 * px, 1.5 * px, colors.paper);
    if (!isOut(focus)) {
      this.drawRays(ctx, focus, cfg);
      if (small) this.drawDot(ctx, focus, 4.5 * px, colors.purpleOnAsphalt, colors.paper, px);
      else this.drawCar(ctx, focus, cfg, colors.purpleOnAsphalt, colors.paper);
    }

    // Marks drawn in pixels over the map: start line, direction of the lap, DRS labels.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const toScreen: ToScreen = (x, y) => [(x - this.camX) * scale + width / 2, (y - this.camY) * scale + height / 2];
    if (!detailed) {
      drawStartLine(ctx, track, toScreen, Math.max(16, 2 * track.halfWidth * scale + 8));
      const every = Math.round(track.n / 8);
      for (let k = 1; k < 8; k++) drawArrow(ctx, track, toScreen, Math.round(every * (k - 0.5)), 6, colors.paper);
      drawArrow(ctx, track, toScreen, Math.round(Math.max(90, 40 * px) / track.spacing), 8, colors.paper);
      drawDrsLabels(ctx, track, toScreen, 16, 12);
    }
  }

  private drawDot(ctx: CanvasRenderingContext2D, car: Car, radius: number, fill: string, stroke: string | null, px: number): void {
    ctx.beginPath();
    ctx.arc(car.x, car.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.lineWidth = 1.5 * px;
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }

  private drawCar(
    ctx: CanvasRenderingContext2D,
    car: Car,
    cfg: SimConfig,
    fill: string,
    stroke: string | null,
  ): void {
    ctx.save();
    ctx.translate(car.x, car.y);
    ctx.rotate(car.heading);
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(-cfg.carLength / 2, -cfg.carWidth / 2, cfg.carLength, cfg.carWidth, 0.5);
    ctx.fill();
    if (stroke) {
      ctx.lineWidth = 0.3;
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
    // Windscreen, so the direction of travel is readable.
    ctx.fillStyle = 'rgba(27, 31, 36, 0.7)';
    ctx.fillRect(cfg.carLength * 0.08, -cfg.carWidth * 0.36, cfg.carLength * 0.2, cfg.carWidth * 0.72);
    ctx.restore();
  }

  private drawWreck(ctx: CanvasRenderingContext2D, car: Car): void {
    const r = 1.1;
    ctx.lineWidth = 0.4;
    ctx.strokeStyle = 'rgba(255, 122, 112, 0.75)';
    ctx.beginPath();
    ctx.moveTo(car.x - r, car.y - r);
    ctx.lineTo(car.x + r, car.y + r);
    ctx.moveTo(car.x + r, car.y - r);
    ctx.lineTo(car.x - r, car.y + r);
    ctx.stroke();
  }

  private drawParked(ctx: CanvasRenderingContext2D, car: Car, cfg: SimConfig): void {
    this.drawCar(ctx, car, cfg, 'rgba(244, 245, 240, 0.28)', null);
  }

  private drawRays(ctx: CanvasRenderingContext2D, car: Car, cfg: SimConfig): void {
    ctx.lineWidth = 0.22;
    ctx.strokeStyle = 'rgba(185, 156, 255, 0.6)';
    ctx.fillStyle = colors.purpleOnAsphalt;
    cfg.rayAngles.forEach((angle, r) => {
      const distance = car.inputs[r] * cfg.rayRanges[r];
      const ex = car.x + Math.cos(car.heading + angle) * distance;
      const ey = car.y + Math.sin(car.heading + angle) * distance;
      ctx.beginPath();
      ctx.moveTo(car.x, car.y);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      if (car.inputs[r] < 0.999) {
        ctx.beginPath();
        ctx.arc(ex, ey, 0.55, 0, Math.PI * 2);
        ctx.fill();
      }
    });
  }
}
