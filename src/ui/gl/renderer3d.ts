import type { SimConfig } from '../../core/config';
import type { GhostPose } from '../../core/ghost';
import { isOut, type Car, type Episode } from '../../core/simulation';
import type { Track } from '../../core/track';
import type { VehicleParams } from '../../core/vehicle';
import type { ShownGhost } from '../ghostKeeper';
import {
  buildCarBody,
  buildWheel,
  HIGH_DETAIL,
  LOW_DETAIL,
  FRONT_AXLE_X,
  FRONT_TRACK_HALF,
  FRONT_TYRE_WIDTH,
  ONBOARD_EYE,
  REAR_AXLE_X,
  REAR_TRACK_HALF,
  REAR_TYRE_WIDTH,
  TYRE_RADIUS,
} from './carMesh';
import { liveryOf, liveryTable } from './liveries';
import { carMatrix, frustumPlanes, lookAt, mat4, multiply, ortho, perspective, sphereVisible, transformPoint, type Mat4, type Vec3 } from './math';
import { faceNormal, INSTANCE_FLOATS, instanced, Material, MeshBuilder, Paint, upload, type GpuMesh, type Point } from './mesh';
import { buildScene, terrainHeight, type Atmosphere, type TrackScene } from './scene';
import { SceneRenderer } from './scene/gpu';
import {
  BODY_FRAGMENT,
  CONTACT_FRAGMENT,
  DEPTH_FRAGMENT,
  FRAME_FLOATS,
  INSTANCED_VERTEX,
  LINE_FRAGMENT,
  LINE_VERTEX,
  PROP_VERTEX,
  SCENE_FRAGMENT,
  SCENE_VERTEX,
  SHADOW_SIZE,
  SKY_FRAGMENT,
  SKY_VERTEX,
  WHEEL_FRAGMENT,
} from './shaders';

export type Camera3D = 'chase' | 'tv' | 'aerial' | 'onboard';

/**
 * Light and air, in linear light. `sun` is the irradiance on a surface facing the sun; the sky
 * colours are radiance. Shadows, the sun disc in the sky and the specular highlights all use the
 * same direction, so they always agree.
 */
const ATMOSPHERE: Atmosphere = {
  sunDirection: normalized([0.52, 0.6, 0.6]),
  sun: [3.1, 2.95, 2.7],
  zenith: [0.09, 0.22, 0.68],
  horizon: [0.5, 0.62, 0.8],
  ground: [0.1, 0.11, 0.075],
  exposure: 0.8,
  haze: 1,
};

/** What the car model shows beyond its pose: the moving parts the car's state drives. */
export interface CarHooks {
  /** DRS flap: 0 closed … 1 fully open. */
  drs: number;
  /** Brake-disc glow on the front and rear axle: 0 cold … 1 glowing. */
  brakeFront: number;
  brakeRear: number;
}

/**
 * Carbon discs start to glow a dull red around this temperature (°C) and are bright orange by
 * the second one. A hard stop from 330 km/h takes the fronts to about 850–1000 °C, the rears to
 * about 600 (the MGU-K does part of the rear braking).
 */
const GLOW_FROM = 450;
const GLOW_TO = 950;

function glow(temperature: number): number {
  const t = Math.max(0, Math.min(1, (temperature - GLOW_FROM) / (GLOW_TO - GLOW_FROM)));
  return t * t * (3 - 2 * t);
}

/** The single adapter from simulation state to the model's moving parts. */
export function carHooks(car: Car, out: CarHooks): CarHooks {
  out.drs = car.drs;
  out.brakeFront = glow(car.brakeTemp[0]);
  out.brakeRear = glow(car.brakeTemp[1]);
  return out;
}

/** Road-wheel angle the physics gives this steering input: full lock when parked, a few degrees at speed. */
function wheelAngle(steer: number, vx: number, p: VehicleParams): number {
  const ratio = vx / p.steerSpeedRef;
  return (steer * p.maxSteer) / (1 + ratio * ratio);
}

/** How much a camera shutter smears the spokes at `speed` m/s: not at all until 2, a full disc from 10. */
function wheelBlur(speed: number): number {
  return Math.min(1, Math.max(0, (speed - 2) / 8));
}

/** `state.z` of the ghost car's instances; a car's is 0 racing, 1 out of the race (LIT_FRAGMENT reads it). */
const GHOST_STATE = 2;

const FOCUS_MARK: readonly [number, number, number] = [0.45, 0.27, 0.92];
const RAY_COLOR: readonly [number, number, number, number] = [0.72, 0.6, 1, 0.9];

function normalized(v: readonly [number, number, number]): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
}

function compile(gl: WebGL2RenderingContext, vertex: string, fragment: string): WebGLProgram {
  const program = gl.createProgram()!;
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'shader');
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'link');
  // Every lit program reads the per-pass uniform block from binding 0 and the shadow map from
  // texture unit 0.
  const block = gl.getUniformBlockIndex(program, 'Frame');
  if (block !== gl.INVALID_INDEX) gl.uniformBlockBinding(program, block, 0);
  gl.useProgram(program);
  const shadowMap = gl.getUniformLocation(program, 'uShadowMap');
  if (shadowMap) gl.uniform1i(shadowMap, 0);
  return program;
}

/** A small purple diamond that floats over the car in focus. */
function buildMarker(): MeshBuilder {
  const m = new MeshBuilder();
  m.material = Material.Light;
  const color = [FOCUS_MARK[0], FOCUS_MARK[1], FOCUS_MARK[2], Paint.Fixed] as const;
  const s = 0.13;
  const ring: Point[] = [[s, 0.3, 0], [0, 0.3, s], [-s, 0.3, 0], [0, 0.3, -s]];
  const triangle = (a: Point, b: Point, c: Point) => {
    const n = faceNormal(a, b, c);
    m.triangle(m.vertex(a, n, color), m.vertex(b, n, color), m.vertex(c, n, color));
  };
  for (let i = 0; i < 4; i++) {
    triangle([0, 0, 0], ring[i], ring[(i + 1) % 4]);
    triangle([0, 0.42, 0], ring[(i + 1) % 4], ring[i]);
  }
  return m;
}

/** The quad under each car that carries its contact shadow. */
function buildContactQuad(): MeshBuilder {
  const m = new MeshBuilder();
  m.face([-3.0, 0.015, -1.25], [3.3, 0.015, -1.25], [3.3, 0.015, 1.25], [-3.0, 0.015, 1.25], [0, 0, 0, Paint.Fixed]);
  return m;
}

/** The car's meshes at one level of detail. */
interface CarMeshes {
  body: GpuMesh;
  front: GpuMesh;
  rear: GpuMesh;
}

/**
 * The cars of one pass at one level of detail: per-instance data for bodies and both wheel
 * sizes, each in its own buffer, and a vertex array per mesh that reads it.
 */
class InstanceSet {
  count = 0;
  body = new Float32Array(0);
  front = new Float32Array(0);
  rear = new Float32Array(0);
  private capacity = 0;
  private readonly buffers: WebGLBuffer[];
  private readonly vaos: GpuMesh[];

  constructor(
    private readonly gl: WebGL2RenderingContext,
    meshes: CarMeshes,
    contact: GpuMesh,
  ) {
    this.buffers = [gl.createBuffer()!, gl.createBuffer()!, gl.createBuffer()!];
    this.vaos = [
      instanced(gl, meshes.body, this.buffers[0]),
      instanced(gl, meshes.front, this.buffers[1]),
      instanced(gl, meshes.rear, this.buffers[2]),
      instanced(gl, contact, this.buffers[0]),
    ];
    this.reserve(128);
  }

  reserve(cars: number): void {
    if (cars <= this.capacity) return;
    this.capacity = Math.max(cars, this.capacity * 2);
    this.body = new Float32Array(this.capacity * INSTANCE_FLOATS);
    this.front = new Float32Array(this.capacity * 2 * INSTANCE_FLOATS);
    this.rear = new Float32Array(this.capacity * 2 * INSTANCE_FLOATS);
    [this.body, this.front, this.rear].forEach((data, k) => {
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.buffers[k]);
      this.gl.bufferData(this.gl.ARRAY_BUFFER, data.byteLength, this.gl.DYNAMIC_DRAW);
    });
  }

  upload(): void {
    const { gl } = this;
    [this.body, this.front, this.rear].forEach((data, k) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[k]);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, this.count * (k === 0 ? 1 : 2) * INSTANCE_FLOATS);
    });
  }

  drawBodies(): void {
    this.drawInstanced(this.vaos[0], this.count);
  }

  drawWheels(): void {
    this.drawInstanced(this.vaos[1], this.count * 2);
    this.drawInstanced(this.vaos[2], this.count * 2);
  }

  drawContacts(): void {
    this.drawInstanced(this.vaos[3], this.count);
  }

  private drawInstanced(mesh: GpuMesh, instances: number): void {
    if (instances === 0) return;
    this.gl.bindVertexArray(mesh.vao);
    this.gl.drawElementsInstanced(this.gl.TRIANGLES, mesh.count, this.gl.UNSIGNED_INT, 0, instances);
  }
}

interface CameraShot {
  fov: number;
  near: number;
  far: number;
  /** Exponential fog density, 1/m. */
  fog: number;
  /** Half-size of the shadow map's square around `shadowFocus`, m; 0 turns sun shadows off. */
  shadowRadius: number;
  up: Vec3;
}

/**
 * The 3D view, in plain WebGL 2: no engine, no dependencies.
 *
 * Each frame has two passes. The shadow pass renders depth from the sun into a 2048² map that
 * covers a square around what the camera is looking at (each camera sets its size, or switches
 * shadows off). The main pass draws the scenery (one static mesh per track), the contact
 * shadows, every car as instanced draws (bodies, then wheels), the marker and sensor rays of the
 * car in focus, the sky behind it all, and finally the see-through ghost car. Cars outside the
 * view (or outside the shadow square) are culled on the CPU before their instances are uploaded,
 * and each car is drawn at the level of detail its size on screen calls for.
 */
export class Renderer3D {
  private readonly gl: WebGL2RenderingContext;
  private readonly sceneProgram: WebGLProgram;
  private readonly bodyProgram: WebGLProgram;
  private readonly wheelProgram: WebGLProgram;
  private readonly contactProgram: WebGLProgram;
  private readonly sceneDepth: WebGLProgram;
  private readonly instancedDepth: WebGLProgram;
  private readonly skyProgram: WebGLProgram;
  private readonly lineProgram: WebGLProgram;
  private readonly skyUniforms: Record<'uRight' | 'uUp' | 'uForward', WebGLUniformLocation | null>;
  private readonly lineUniforms: Record<'uViewProjection' | 'uColor', WebGLUniformLocation | null>;

  private readonly frame = new Float32Array(FRAME_FLOATS);
  private readonly frameBuffer: WebGLBuffer;
  private readonly shadowTexture: WebGLTexture;
  private readonly shadowTarget: WebGLFramebuffer;
  private readonly emptyVao: WebGLVertexArrayObject;

  /** Instance sets of each pass, indexed by level of detail (0 high, 1 low). */
  private readonly main: InstanceSet[];
  private readonly shadow: InstanceSet[];
  /** The ghost car alone, at high detail: one instance in a pass of its own. */
  private readonly ghostSet: InstanceSet;
  private readonly marker: GpuMesh;
  private readonly markerBuffer: WebGLBuffer;
  private readonly markerData = new Float32Array(INSTANCE_FLOATS);
  private readonly rayBuffer: WebGLBuffer;
  private readonly rayVao: WebGLVertexArrayObject;
  private rayData = new Float32Array(64 * 6);

  /** The circuit's scenery (chunked, culled per pass) and its light: each theme has its own sun. */
  private readonly scenery: SceneRenderer;
  private atmosphere: Atmosphere = ATMOSPHERE;
  private scene: TrackScene | null = null;
  private track: Track | null = null;

  /** Per car, recomputed each frame: body matrix, four wheel matrices and per-instance state. */
  private carModels = new Float32Array(0);
  private wheelModels = new Float32Array(0);
  private carStates = new Float32Array(0);
  private wheelStates = new Float32Array(0);
  /** Cars hidden this frame because another one sits on exactly the same spot. */
  private stacked = new Uint8Array(0);
  private shown = new Int32Array(0);
  /** Level of detail of each car this frame, from its size on screen. */
  private detail = new Uint8Array(0);
  private readonly hooks: CarHooks = { drs: 0, brakeFront: 0, brakeRear: 0 };

  private readonly projection = mat4();
  private readonly view = mat4();
  private readonly viewProjection = mat4();
  private readonly lightView = mat4();
  private readonly lightProjection = mat4();
  private readonly lightViewProjection = mat4();
  private readonly shadowMatrix = mat4();
  private readonly bias = mat4();
  private readonly model = mat4();
  private readonly local = mat4();
  private readonly wheel = mat4();
  private readonly planes = new Float32Array(24);
  private readonly scratch: Vec3 = [0, 0, 0];

  private eye: Vec3 = [0, 50, 0];
  private target: Vec3 = [0, 0, 0];
  private shadowFocus: Vec3 = [0, 0, 0];
  private settled = false;
  private chaseHeading = 0;
  private tvSpot = -1;
  private orbit = 0;
  private lastTime = 0;
  private clock = 0;

  static create(canvas: HTMLCanvasElement): Renderer3D | null {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false });
    if (!gl) return null;
    try {
      return new Renderer3D(canvas, gl);
    } catch {
      return null;
    }
  }

  private constructor(
    private readonly canvas: HTMLCanvasElement,
    gl: WebGL2RenderingContext,
  ) {
    this.gl = gl;
    this.sceneProgram = compile(gl, SCENE_VERTEX, SCENE_FRAGMENT);
    this.bodyProgram = compile(gl, INSTANCED_VERTEX, BODY_FRAGMENT);
    this.wheelProgram = compile(gl, INSTANCED_VERTEX, WHEEL_FRAGMENT);
    this.contactProgram = compile(gl, INSTANCED_VERTEX, CONTACT_FRAGMENT);
    this.sceneDepth = compile(gl, SCENE_VERTEX, DEPTH_FRAGMENT);
    this.instancedDepth = compile(gl, INSTANCED_VERTEX, DEPTH_FRAGMENT);
    this.skyProgram = compile(gl, SKY_VERTEX, SKY_FRAGMENT);
    this.lineProgram = compile(gl, LINE_VERTEX, LINE_FRAGMENT);
    this.scenery = new SceneRenderer(gl, {
      scene: this.sceneProgram,
      sceneDepth: this.sceneDepth,
      prop: compile(gl, PROP_VERTEX, SCENE_FRAGMENT),
      propDepth: compile(gl, PROP_VERTEX, DEPTH_FRAGMENT),
    });
    this.skyUniforms = {
      uRight: gl.getUniformLocation(this.skyProgram, 'uRight'),
      uUp: gl.getUniformLocation(this.skyProgram, 'uUp'),
      uForward: gl.getUniformLocation(this.skyProgram, 'uForward'),
    };
    this.lineUniforms = {
      uViewProjection: gl.getUniformLocation(this.lineProgram, 'uViewProjection'),
      uColor: gl.getUniformLocation(this.lineProgram, 'uColor'),
    };
    gl.useProgram(this.bodyProgram);
    gl.uniform4fv(gl.getUniformLocation(this.bodyProgram, 'uLivery'), liveryTable());

    this.frameBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.frameBuffer);
    gl.bufferData(gl.UNIFORM_BUFFER, this.frame.byteLength, gl.DYNAMIC_DRAW);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, this.frameBuffer);

    // Shadow map: a depth texture read with hardware comparison (bilinear PCF per tap).
    this.shadowTexture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTexture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW_SIZE, SHADOW_SIZE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    this.shadowTarget = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowTarget);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTexture, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('shadow map');
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    // Texture-space bias: clip coordinates [-1, 1] → [0, 1].
    this.bias.set([0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0.5, 0, 0.5, 0.5, 0.5, 1]);

    this.emptyVao = gl.createVertexArray()!;
    const meshes = [HIGH_DETAIL, LOW_DETAIL].map(
      (detail): CarMeshes => ({
        body: upload(gl, buildCarBody(detail)),
        front: upload(gl, buildWheel(FRONT_TYRE_WIDTH, detail)),
        rear: upload(gl, buildWheel(REAR_TYRE_WIDTH, detail)),
      }),
    );
    const contact = upload(gl, buildContactQuad());
    this.main = meshes.map((m) => new InstanceSet(gl, m, contact));
    this.shadow = meshes.map((m) => new InstanceSet(gl, m, contact));
    this.ghostSet = new InstanceSet(gl, meshes[0], contact);
    this.markerBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.markerBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.markerData.byteLength, gl.DYNAMIC_DRAW);
    this.marker = instanced(gl, upload(gl, buildMarker()), this.markerBuffer);

    this.rayVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.rayVao);
    this.rayBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.rayBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.rayData.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }

  setTrack(track: Track): void {
    this.track = track;
    this.scene = buildScene(track);
    this.scenery.setScene(this.scene);
    this.atmosphere = this.scene.atmosphere;
    this.settled = false;
    this.tvSpot = -1;
  }

  /** Called when the view is switched to, so the camera starts in place instead of flying in. */
  resetCamera(): void {
    this.settled = false;
    this.tvSpot = -1;
  }

  /**
   * `focus` is the car the camera follows and marks: the leader, or a car picked in the timing
   * tower. `ghost` is the record lap where it stands now, with the id of the car that set it.
   */
  draw(episode: Episode, cfg: SimConfig, steps: number, mode: Camera3D, focus: Car, ghost: ShownGhost | null): void {
    const { gl, scene, track } = this;
    if (!scene || !track) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    const height = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }

    const now = performance.now();
    const elapsed = this.lastTime ? Math.min(0.1, (now - this.lastTime) / 1000) : 0;
    this.lastTime = now;
    this.clock += elapsed;

    const shot = this.placeCamera(focus, mode, steps * cfg.dt, elapsed);
    perspective(this.projection, shot.fov, width / height, shot.near, shot.far);
    lookAt(this.view, this.eye, this.target, shot.up);
    multiply(this.viewProjection, this.projection, this.view);

    // Cars do not collide, so other cars can sit right on top of the car in focus. Keep the ones
    // that would fill the lens out of the shot: around it on board, and between the camera and it
    // in the chase view.
    const clearance = mode === 'onboard' ? 6 : mode === 'chase' ? 2.6 : 0;
    this.prepareCars(episode.cars, focus, clearance, height / (2 * Math.tan(shot.fov / 2)), cfg.car);
    if (shot.shadowRadius > 0) this.shadowPass(episode.cars, shot.shadowRadius);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    this.writeFrame(this.viewProjection, shot);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTexture);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);

    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    frustumPlanes(this.viewProjection, this.planes);
    this.scenery.draw(this.planes, this.eye);

    this.fillInstances(this.main, episode.cars, this.planes);
    // Contact shadows first, blended onto the road without writing depth.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(-2, -4);
    gl.useProgram(this.contactProgram);
    for (const set of this.main) set.drawContacts();
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.useProgram(this.bodyProgram);
    for (const set of this.main) set.drawBodies();
    gl.useProgram(this.wheelProgram);
    for (const set of this.main) set.drawWheels();

    if (!isOut(focus)) {
      if (mode !== 'onboard') this.drawMarker(focus, shot);
      this.drawRays(focus, cfg);
    }
    // Sky last, at the far plane: only the pixels nothing else covered pay for it.
    this.drawSky(shot, width / height);
    // The ghost after the sky, which would otherwise paint over it wherever it stands against the
    // sky: the ghost writes no depth.
    if (ghost) this.drawGhost(ghost.pose, ghost.carId, focus, clearance, cfg.car);
    gl.bindVertexArray(null);
  }

  /**
   * The ghost car, see-through and paler (LIT_FRAGMENT, state.z 2), in a pass of its own after the
   * solid ones. It casts no shadow, neither from the sun nor on contact: it is not really there.
   * It writes no depth, so whatever it passes in front of still shows through. It never covers the
   * car in focus: it is left out of the shot by the rule that keeps cars out of the lens, and by
   * the one that draws one car per spot. When the car in focus drives the record lap itself (an
   * elite kept as it was, on the lap the record was set), the two coincide for the whole lap.
   */
  private drawGhost(pose: GhostPose, carId: number, focus: Car, clearance: number, params: VehicleParams): void {
    if (samePlace(pose, focus) || this.inTheWay(pose, focus, clearance)) return;
    if (!sphereVisible(this.planes, pose.x, pose.z + 0.5, pose.y, 3.4)) return;
    const { gl } = this;
    const set = this.ghostSet;
    const F = INSTANCE_FLOATS;
    carMatrix(this.model, pose.x, pose.y, pose.z, pose.heading, pose.pitch, pose.roll);
    set.body.set(this.model, 0);
    writeState(set.body, 16, liveryOf(carId), 0, GHOST_STATE, 0);
    // The fronts turn as the car steers. The lap keeps no distance to roll the wheels by: they stay
    // put, and the spoke blur of a moving car hides it.
    const steer = wheelAngle(pose.steer, pose.vx, params);
    this.wheelMatrix(set.front, 0, FRONT_AXLE_X, -FRONT_TRACK_HALF, steer, 0, true);
    this.wheelMatrix(set.front, F, FRONT_AXLE_X, FRONT_TRACK_HALF, steer, 0, false);
    this.wheelMatrix(set.rear, 0, REAR_AXLE_X, -REAR_TRACK_HALF, 0, 0, true);
    this.wheelMatrix(set.rear, F, REAR_AXLE_X, REAR_TRACK_HALF, 0, 0, false);
    const blur = wheelBlur(pose.vx);
    for (let k = 0; k < 2; k++) {
      writeState(set.front, k * F + 16, carId % 3, 0, GHOST_STATE, blur);
      writeState(set.rear, k * F + 16, carId % 3, 0, GHOST_STATE, blur);
    }
    set.count = 1;
    set.upload();

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.useProgram(this.bodyProgram);
    set.drawBodies();
    gl.useProgram(this.wheelProgram);
    set.drawWheels();
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  /** Pose and state of every car (and of each of its wheels) for this frame. */
  private prepareCars(cars: readonly Car[], focus: Car, clearance: number, pixelsPerMetre: number, params: VehicleParams): void {
    const n = cars.length;
    if (this.carStates.length < n * 4) {
      this.carModels = new Float32Array(n * 16);
      this.wheelModels = new Float32Array(n * 64);
      this.carStates = new Float32Array(n * 4);
      this.wheelStates = new Float32Array(n * 8);
      this.stacked = new Uint8Array(n);
      this.shown = new Int32Array(n);
      this.detail = new Uint8Array(n);
      for (const set of [...this.main, ...this.shadow]) set.reserve(n);
    }
    // The whole field starts on the same spot, and identical cars drawn on top of each other
    // flicker between their liveries. Draw one per spot: the focused car's, if it is there.
    let shown = 0;
    const first = cars.indexOf(focus);
    for (let k = -1; k < n; k++) {
      const i = k < 0 ? first : k;
      if (k >= 0 && i === first) continue;
      const car = cars[i];
      let stacked = car !== focus && this.inTheWay(car, focus, clearance) ? 1 : 0;
      for (let j = 0; j < shown && !stacked; j++) {
        if (samePlace(cars[this.shown[j]], car)) {
          stacked = 1;
          break;
        }
      }
      this.stacked[i] = stacked;
      if (!stacked) this.shown[shown++] = i;
    }
    for (let i = 0; i < n; i++) {
      const car = cars[i];
      const out = isOut(car) ? 1 : 0;
      // Full detail only where the car is big enough on screen to show it.
      const distance = Math.hypot(car.x - this.eye[0], car.z - this.eye[1], car.y - this.eye[2]) || 1;
      this.detail[i] = (5.6 * pixelsPerMetre) / distance > 140 ? 0 : 1;
      carMatrix(this.model, car.x, car.y, car.z, car.heading, car.pitch, car.roll);
      this.carModels.set(this.model, i * 16);
      carHooks(car, this.hooks);
      this.carStates[i * 4] = liveryOf(car.id);
      this.carStates[i * 4 + 1] = this.hooks.drs;
      this.carStates[i * 4 + 2] = out;
      this.carStates[i * 4 + 3] = 0;

      // Wheels roll with the distance covered; the fronts turn with the steering. A camera
      // shutter smears the spokes once the car is moving.
      const spin = car.progress / TYRE_RADIUS;
      const steer = wheelAngle(car.steer, car.vx, params);
      const blur = wheelBlur(car.speed);
      const models = this.wheelModels;
      this.wheelMatrix(models, i * 64, FRONT_AXLE_X, -FRONT_TRACK_HALF, steer, spin, true);
      this.wheelMatrix(models, i * 64 + 16, FRONT_AXLE_X, FRONT_TRACK_HALF, steer, spin, false);
      this.wheelMatrix(models, i * 64 + 32, REAR_AXLE_X, -REAR_TRACK_HALF, 0, spin, true);
      this.wheelMatrix(models, i * 64 + 48, REAR_AXLE_X, REAR_TRACK_HALF, 0, spin, false);
      const compound = car.id % 3;
      const w = this.wheelStates;
      w[i * 8] = w[i * 8 + 4] = compound;
      w[i * 8 + 1] = this.hooks.brakeFront;
      w[i * 8 + 5] = this.hooks.brakeRear;
      w[i * 8 + 2] = w[i * 8 + 6] = out;
      w[i * 8 + 3] = w[i * 8 + 7] = blur;
    }
  }

  /** Whether a car (or the ghost) is within `clearance` of the line from the camera to the car in focus (on the map). */
  private inTheWay(car: { readonly x: number; readonly y: number }, focus: Car, clearance: number): boolean {
    if (clearance <= 0) return false;
    const ex = this.eye[0];
    const ez = this.eye[2];
    const dx = focus.x - ex;
    const dz = focus.y - ez;
    const length2 = dx * dx + dz * dz;
    const t = length2 > 1 ? Math.max(0, Math.min(1, ((car.x - ex) * dx + (car.y - ez) * dz) / length2)) : 1;
    return Math.hypot(car.x - (ex + dx * t), car.y - (ez + dz * t)) < clearance;
  }

  /**
   * World matrix of a wheel, written into `out` at `offset`: the wheel mesh has its outer face
   * towards +z, so left-hand wheels are turned round (and spin the other way in their own frame).
   */
  private wheelMatrix(out: Float32Array, offset: number, x: number, z: number, steer: number, spin: number, left: boolean): void {
    const cs = Math.cos(steer);
    const ss = Math.sin(steer);
    const phi = left ? spin : -spin;
    const cp = Math.cos(phi);
    const sp = Math.sin(phi);
    const flip = left ? -1 : 1;
    const l = this.local;
    // Columns: spin about the axle, then the left-side flip, then steering about the vertical.
    const column = (at: number, vx: number, vy: number, vz: number) => {
      vx *= flip;
      vz *= flip;
      l[at] = vx * cs - vz * ss;
      l[at + 1] = vy;
      l[at + 2] = vx * ss + vz * cs;
      l[at + 3] = 0;
    };
    column(0, cp, sp, 0);
    column(4, -sp, cp, 0);
    column(8, 0, 0, 1);
    l[12] = x;
    l[13] = TYRE_RADIUS;
    l[14] = z;
    l[15] = 1;
    // this.model still holds the matrix of the car this wheel belongs to.
    multiply(this.wheel, this.model, l);
    out.set(this.wheel, offset);
  }

  /** Copies the cars that pass the frustum test into the instance sets of a pass and uploads them. */
  private fillInstances(sets: InstanceSet[], cars: readonly Car[], planes: Float32Array): void {
    const F = INSTANCE_FLOATS;
    for (const set of sets) set.count = 0;
    for (let i = 0; i < cars.length; i++) {
      const m = i * 16;
      if (this.stacked[i]) continue;
      if (!sphereVisible(planes, this.carModels[m + 12], this.carModels[m + 13] + 0.5, this.carModels[m + 14], 3.4)) continue;
      const set = sets[this.detail[i]];
      const count = set.count;
      copy(set.body, count * F, this.carModels, m, 16);
      copy(set.body, count * F + 16, this.carStates, i * 4, 4);
      for (let k = 0; k < 2; k++) {
        copy(set.front, (count * 2 + k) * F, this.wheelModels, (i * 4 + k) * 16, 16);
        copy(set.front, (count * 2 + k) * F + 16, this.wheelStates, i * 8, 4);
        copy(set.rear, (count * 2 + k) * F, this.wheelModels, (i * 4 + 2 + k) * 16, 16);
        copy(set.rear, (count * 2 + k) * F + 16, this.wheelStates, i * 8 + 4, 4);
      }
      set.count++;
    }
    for (const set of sets) set.upload();
  }

  /**
   * Depth from the sun over a square of half-size `radius` around the shadow focus. The square
   * moves in whole texels, so shadow edges do not crawl as the camera follows a car.
   */
  private shadowPass(cars: readonly Car[], radius: number): void {
    const { gl } = this;
    const sun = this.atmosphere.sunDirection;
    const focus = this.shadowFocus;
    // Casters up to this far towards the sun still land in the map (trees, gantries, hills).
    const reach = radius + 150;
    lookAt(this.lightView, [focus[0] + sun[0] * reach, focus[1] + sun[1] * reach, focus[2] + sun[2] * reach], focus);
    ortho(this.lightProjection, -radius, radius, -radius, radius, 1, reach * 2);
    const vp = multiply(this.lightViewProjection, this.lightProjection, this.lightView);
    const texel = 2 / SHADOW_SIZE;
    vp[12] = Math.round(vp[12] / texel) * texel;
    vp[13] = Math.round(vp[13] / texel) * texel;
    multiply(this.shadowMatrix, this.bias, vp);

    frustumPlanes(vp, this.planes);
    this.fillInstances(this.shadow, cars, this.planes);
    this.writeFrame(vp, null);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowTarget);
    gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.6, 3);
    this.scenery.drawShadow(this.planes, this.eye);
    gl.useProgram(this.instancedDepth);
    for (const set of this.shadow) {
      set.drawBodies();
      set.drawWheels();
    }
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.bindVertexArray(null);
  }

  /** Fills the shared uniform block; `shot` is null in the shadow pass. */
  private writeFrame(viewProjection: Mat4, shot: CameraShot | null): void {
    const f = this.frame;
    const a = this.atmosphere;
    f.set(viewProjection, 0);
    f.set(this.shadowMatrix, 16);
    f.set([this.eye[0], this.eye[1], this.eye[2], 0], 32);
    f.set([a.sunDirection[0], a.sunDirection[1], a.sunDirection[2], shot && shot.shadowRadius > 0 ? 1 : 0], 36);
    f.set([a.sun[0], a.sun[1], a.sun[2], a.exposure], 40);
    f.set([a.zenith[0], a.zenith[1], a.zenith[2], shot ? shot.fog : 0], 44);
    f.set([a.horizon[0], a.horizon[1], a.horizon[2], 0], 48);
    f.set([a.ground[0], a.ground[1], a.ground[2], shot ? (2 * shot.shadowRadius) / SHADOW_SIZE : 0], 52);
    const { gl } = this;
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.frameBuffer);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, f);
  }

  /** Full-screen sky behind everything: each pixel looks up its own view direction. */
  private drawSky(shot: CameraShot, aspect: number): void {
    const { gl } = this;
    const fwd = normalized([this.target[0] - this.eye[0], this.target[1] - this.eye[1], this.target[2] - this.eye[2]]);
    const u = shot.up;
    const right = normalized([fwd[1] * u[2] - fwd[2] * u[1], fwd[2] * u[0] - fwd[0] * u[2], fwd[0] * u[1] - fwd[1] * u[0]]);
    const up = [right[1] * fwd[2] - right[2] * fwd[1], right[2] * fwd[0] - right[0] * fwd[2], right[0] * fwd[1] - right[1] * fwd[0]];
    const t = Math.tan(shot.fov / 2);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(false);
    gl.useProgram(this.skyProgram);
    gl.uniform3f(this.skyUniforms.uRight, right[0] * t * aspect, right[1] * t * aspect, right[2] * t * aspect);
    gl.uniform3f(this.skyUniforms.uUp, up[0] * t, up[1] * t, up[2] * t);
    gl.uniform3f(this.skyUniforms.uForward, fwd[0], fwd[1], fwd[2]);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.depthMask(true);
    gl.depthFunc(gl.LESS);
  }

  /** A small diamond over the car in focus, turning slowly; it grows with distance so it stays visible. */
  private drawMarker(focus: Car, shot: CameraShot): void {
    const { gl } = this;
    carMatrix(this.model, focus.x, focus.y, focus.z, focus.heading, focus.pitch, focus.roll);
    const p = transformPoint(this.model, 0.25, 1.32 + Math.sin(this.clock * 2.4) * 0.04, 0, this.scratch);
    const distance = Math.hypot(p[0] - this.eye[0], p[1] - this.eye[1], p[2] - this.eye[2]);
    const scale = Math.max(1, (distance * Math.tan(shot.fov / 2)) / 12);
    const c = Math.cos(this.clock * 1.5) * scale;
    const s = Math.sin(this.clock * 1.5) * scale;
    const data = this.markerData;
    data.set([c, 0, -s, 0, 0, scale, 0, 0, s, 0, c, 0, p[0], p[1] + (scale - 1) * 0.3, p[2], 1, 0, 0, 0, 0]);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.markerBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
    gl.useProgram(this.bodyProgram);
    gl.bindVertexArray(this.marker.vao);
    gl.drawElementsInstanced(gl.TRIANGLES, this.marker.count, gl.UNSIGNED_INT, 0, 1);
  }

  /** The distance sensors of the car in focus, drawn as thin lines at sidepod height. */
  private drawRays(car: Car, cfg: SimConfig): void {
    const { gl } = this;
    const count = Math.min(cfg.rayAngles.length, 64);
    const data = this.rayData;
    const y = car.z + 0.5;
    for (let r = 0; r < count; r++) {
      const distance = car.inputs[r] * cfg.rayRanges[r];
      const a = car.heading + cfg.rayAngles[r];
      data[r * 6] = car.x;
      data[r * 6 + 1] = y;
      data[r * 6 + 2] = car.y;
      data[r * 6 + 3] = car.x + Math.cos(a) * distance;
      data[r * 6 + 4] = y;
      data[r * 6 + 5] = car.y + Math.sin(a) * distance;
    }
    gl.useProgram(this.lineProgram);
    gl.uniformMatrix4fv(this.lineUniforms.uViewProjection, false, this.viewProjection);
    gl.uniform4f(this.lineUniforms.uColor, RAY_COLOR[0], RAY_COLOR[1], RAY_COLOR[2], RAY_COLOR[3]);
    gl.bindVertexArray(this.rayVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.rayBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, count * 6);
    gl.drawArrays(gl.LINES, 0, count * 2);
  }

  /**
   * Places the camera for this frame. `simDt` is the simulated time that passed (so camera lag is
   * the same at any simulation speed); `elapsed` is wall-clock time (for the slow aerial orbit).
   */
  private placeCamera(subject: Car, mode: Camera3D, simDt: number, elapsed: number): CameraShot {
    const scene = this.scene!;
    const fx = Math.cos(subject.heading);
    const fz = Math.sin(subject.heading);
    const car: Vec3 = [subject.x, subject.z, subject.y];
    let up: Vec3 = [0, 1, 0];
    let eye: Vec3;
    let target: Vec3;
    let focus: Vec3;
    let fov = deg(46);
    let near = 0.3;
    // Far enough for the mountains on the horizon; the haze has swallowed everything beyond.
    let far = 30000;
    let fog = this.atmosphere.haze / 2600;
    let shadowRadius = 50;
    /** Fraction of the way the target moves towards its new position this frame. */
    let follow = 1;

    if (mode === 'chase') {
      // Low and close behind, like a broadcast chase shot. The camera swings round a corner a
      // beat after the car does, so the car slides across the frame instead of sitting still.
      if (!this.settled) this.chaseHeading = subject.heading;
      this.chaseHeading += wrapAngle(subject.heading - this.chaseHeading) * (1 - Math.exp(-simDt * 5));
      const hx = Math.cos(this.chaseHeading);
      const hz = Math.sin(this.chaseHeading);
      eye = [car[0] - hx * 6.4, car[1] + 1.45, car[2] - hz * 6.4];
      target = [car[0] + fx * 5, car[1] + 0.75, car[2] + fz * 5];
      focus = [car[0] + fx * 20, car[1], car[2] + fz * 20];
    } else if (mode === 'onboard') {
      // Bolted to the airbox: moves with every pitch and roll of the car, the halo in frame.
      carMatrix(this.model, subject.x, subject.y, subject.z, subject.heading, subject.pitch, subject.roll);
      eye = transformPoint(this.model, ONBOARD_EYE[0], ONBOARD_EYE[1], ONBOARD_EYE[2], [0, 0, 0]);
      target = transformPoint(this.model, ONBOARD_EYE[0] + 20, ONBOARD_EYE[1] - 1.7, 0, [0, 0, 0]);
      up = [this.model[4], this.model[5], this.model[6]];
      fov = deg(54);
      near = 0.12;
      shadowRadius = 40;
      focus = [car[0] + fx * 22, car[1], car[2] + fz * 22];
    } else if (mode === 'tv') {
      // Trackside cameras on tall posts. Prefer one the car is driving towards, with a clear
      // view over the terrain; cut to another only when it is clearly better.
      const spots = scene.tvSpots;
      // Posts a few metres taller than the scenery's spots, to see over grandstands and barriers.
      const post = (k: number): Vec3 => [spots[k][0], spots[k][1] + 5, spots[k][2]];
      const score = (k: number) => {
        const dx = spots[k][0] - car[0];
        const dz = spots[k][2] - car[2];
        const d = Math.hypot(dx, dz) || 1;
        const ahead = (dx * fx + dz * fz) / d;
        return d * (ahead > 0 ? 1 - 0.35 * ahead : 1 - 0.6 * ahead) * (this.canSee(post(k), car) ? 1 : 4);
      };
      const current = this.tvSpot >= 0 && this.tvSpot < spots.length ? score(this.tvSpot) : Infinity;
      let best = this.tvSpot;
      let bestScore = Infinity;
      for (let k = 0; k < spots.length; k++) {
        const s = score(k);
        if (s < bestScore) {
          best = k;
          bestScore = s;
        }
      }
      if (best !== this.tvSpot && bestScore < current * 0.7) {
        this.tvSpot = best;
        this.settled = false;
      }
      eye = this.tvSpot >= 0 ? post(this.tvSpot) : [car[0] + 30, car[1] + 12, car[2] + 30];
      // Aim a little ahead of the car, as a camera operator leads a moving subject.
      const lead = Math.min(subject.speed * 0.12, 3);
      target = [car[0] + fx * lead, car[1] + 0.6, car[2] + fz * lead];
      const d = Math.hypot(eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]);
      fov = Math.max(deg(2.5), Math.min(deg(42), 2 * Math.atan(4.6 / d)));
      near = 1;
      follow = 1 - Math.exp(-simDt * 9);
      shadowRadius = 30;
      focus = [...car];
    } else {
      // A slow helicopter orbit over the whole circuit.
      this.orbit += elapsed * 0.05;
      const r = scene.radius;
      eye = [scene.center[0] + Math.sin(this.orbit) * r * 1.1, scene.center[1] + r * 0.85, scene.center[2] + Math.cos(this.orbit) * r * 1.1];
      target = [...scene.center];
      fov = deg(44);
      near = 2;
      far = Math.max(r * 12, 60000);
      fog = (this.atmosphere.haze * 0.12) / r;
      shadowRadius = r * 1.15;
      focus = [...scene.center];
    }

    // Never let the camera dip under a hill.
    if (mode !== 'onboard') eye[1] = Math.max(eye[1], terrainHeight(scene.terrain, eye[0], eye[2]) + 1.2);

    if (!this.settled || follow >= 1) {
      this.target = target;
    } else {
      for (let i = 0; i < 3; i++) this.target[i] += (target[i] - this.target[i]) * follow;
    }
    this.eye = eye;
    this.settled = true;
    this.shadowFocus = focus;
    return { fov, near, far, fog, shadowRadius, up };
  }

  /** Whether the terrain leaves a clear line of sight from a camera post to the car. */
  private canSee(from: Vec3, to: Vec3): boolean {
    const terrain = this.scene!.terrain;
    for (let k = 1; k < 10; k++) {
      const t = k / 10;
      const x = from[0] + (to[0] - from[0]) * t;
      const y = from[1] + (to[1] - from[1]) * t;
      const z = from[2] + (to[2] - from[2]) * t;
      if (terrainHeight(terrain, x, z) > y - 0.4) return false;
    }
    return true;
  }
}

function deg(d: number): number {
  return (d * Math.PI) / 180;
}

function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/** Where a car or the ghost stands on the map, and which way it faces. */
type Spot = { readonly x: number; readonly y: number; readonly heading: number };

/**
 * Whether two cars (or a car and the ghost) stand on the same spot facing the same way, so that
 * only one of them is drawn: identical cars drawn on top of each other flicker between their
 * liveries, and the ghost drawn over a car washes it out. The headings are compared modulo a full
 * turn, because the simulator never wraps them: at the same spot, a car on its second lap faces
 * 2π more than a car on its first.
 */
function samePlace(a: Spot, b: Spot): boolean {
  return Math.abs(a.x - b.x) < 0.6 && Math.abs(a.y - b.y) < 0.6 && Math.abs(wrapAngle(a.heading - b.heading)) < 0.1;
}

function copy(dst: Float32Array, at: number, src: Float32Array, from: number, count: number): void {
  for (let k = 0; k < count; k++) dst[at + k] = src[from + k];
}

/** The four floats of an instance's state (location 8), written at `at`. */
function writeState(dst: Float32Array, at: number, x: number, y: number, z: number, w: number): void {
  dst[at] = x;
  dst[at + 1] = y;
  dst[at + 2] = z;
  dst[at + 3] = w;
}
