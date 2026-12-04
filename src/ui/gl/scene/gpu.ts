import type { Vec3 } from '../math';
import { sphereVisible } from '../math';
import { vertexLayout } from '../mesh';
import { Layer, type LayerId } from './geometry';
import type { TrackScene } from './index';
import { PROP_FLOATS } from './vegetation';

export interface ScenePrograms {
  scene: WebGLProgram;
  sceneDepth: WebGLProgram;
  prop: WebGLProgram;
  propDepth: WebGLProgram;
}

/**
 * Draws a track's scenery: one vertex and index buffer for all static chunks, plus one instance
 * buffer for every tree, rock and boat. Each pass first tests every chunk's bounding sphere
 * against its frustum, then draws each layer as a few long runs of neighbouring visible chunks.
 * The shadow pass draws only what stands up (casters and props); the ground only receives.
 */
export class SceneRenderer {
  private scene: TrackScene | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private buffers: WebGLBuffer[] = [];
  private vaos: WebGLVertexArrayObject[] = [];
  private props: Array<{ vaos: WebGLVertexArrayObject[]; counts: number[]; lodDistance: number }> = [];
  private instances: WebGLBuffer | null = null;
  private visible = new Uint8Array(0);
  private propVisible = new Uint8Array(0);
  /** Distance from the eye to each chunk's bounding sphere (m). */
  private distance = new Float32Array(0);

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly programs: ScenePrograms,
  ) {}

  setScene(scene: TrackScene): void {
    this.release();
    const { gl } = this;
    this.scene = scene;
    const packed = scene.packed;
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    const vertices = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
    gl.bufferData(gl.ARRAY_BUFFER, packed.vertices, gl.STATIC_DRAW);
    vertexLayout(gl);
    const indices = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, packed.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    this.buffers.push(vertices, indices);

    const props = scene.props;
    this.instances = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    gl.bufferData(gl.ARRAY_BUFFER, props.data.byteLength > 0 ? props.data : new Float32Array(PROP_FLOATS), gl.STATIC_DRAW);
    this.buffers.push(this.instances);
    for (const kind of props.kinds) {
      const vaos: WebGLVertexArrayObject[] = [];
      const counts: number[] = [];
      for (const lod of kind.lods) {
        const vao = gl.createVertexArray()!;
        gl.bindVertexArray(vao);
        const vb = gl.createBuffer()!;
        gl.bindBuffer(gl.ARRAY_BUFFER, vb);
        gl.bufferData(gl.ARRAY_BUFFER, lod.vertexBytes, gl.STATIC_DRAW);
        vertexLayout(gl);
        const ib = gl.createBuffer()!;
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, lod.indices.subarray(0, lod.indexCount), gl.STATIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
        for (const location of [4, 5]) {
          gl.enableVertexAttribArray(location);
          gl.vertexAttribPointer(location, 4, gl.FLOAT, false, PROP_FLOATS * 4, (location - 4) * 16);
          gl.vertexAttribDivisor(location, 1);
        }
        gl.bindVertexArray(null);
        this.buffers.push(vb, ib);
        this.vaos.push(vao);
        vaos.push(vao);
        counts.push(lod.indexCount);
      }
      this.props.push({ vaos, counts, lodDistance: kind.lodDistance });
    }
    this.visible = new Uint8Array(packed.chunks);
    this.propVisible = new Uint8Array(props.cells);
    this.distance = new Float32Array(props.cells);
  }

  release(): void {
    const { gl } = this;
    if (this.vao) gl.deleteVertexArray(this.vao);
    for (const vao of this.vaos) gl.deleteVertexArray(vao);
    for (const buffer of this.buffers) gl.deleteBuffer(buffer);
    this.vao = null;
    this.vaos = [];
    this.buffers = [];
    this.props = [];
    this.instances = null;
    this.scene = null;
  }

  /** Main pass: ground (pushed back in depth), what lies on it, what stands, fences, then props. */
  draw(planes: Float32Array, eye: Vec3): void {
    const { gl } = this;
    if (!this.scene || !this.vao) return;
    this.cull(planes, eye);
    gl.useProgram(this.programs.scene);
    gl.bindVertexArray(this.vao);
    // The terrain loses every depth tie with the road, verges and paint laid over it.
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.5, 6);
    this.drawLayer(Layer.Ground);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    this.drawLayer(Layer.Flat);
    this.drawLayer(Layer.Caster);
    // Mesh fences let the view through: their coverage turns into MSAA sample coverage.
    gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    this.drawLayer(Layer.Fence);
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    gl.useProgram(this.programs.prop);
    this.drawProps(false);
  }

  /** Shadow pass (sun's view): only what stands up casts. */
  drawShadow(planes: Float32Array, eye: Vec3): void {
    const { gl } = this;
    if (!this.scene || !this.vao) return;
    this.cull(planes, eye);
    gl.useProgram(this.programs.sceneDepth);
    gl.bindVertexArray(this.vao);
    this.drawLayer(Layer.Caster);
    gl.useProgram(this.programs.propDepth);
    // A tree's simple mesh casts nearly the same shadow as its detailed one.
    this.drawProps(true);
  }

  private cull(planes: Float32Array, eye: Vec3): void {
    const bounds = this.scene!.packed.bounds;
    for (let c = 0; c < this.visible.length; c++) {
      const r = bounds[c * 4 + 3];
      this.visible[c] = r >= 0 && sphereVisible(planes, bounds[c * 4], bounds[c * 4 + 1], bounds[c * 4 + 2], r) ? 1 : 0;
    }
    // Props by their own smaller cells, with the distance that picks their level of detail.
    const cells = this.scene!.props.bounds;
    for (let c = 0; c < this.propVisible.length; c++) {
      const r = cells[c * 4 + 3];
      const x = cells[c * 4];
      const y = cells[c * 4 + 1];
      const z = cells[c * 4 + 2];
      this.propVisible[c] = r >= 0 && sphereVisible(planes, x, y, z, r) ? 1 : 0;
      this.distance[c] = Math.max(0, Math.hypot(x - eye[0], y - eye[1], z - eye[2]) - r);
    }
  }

  private drawLayer(layer: LayerId): void {
    const { gl } = this;
    const packed = this.scene!.packed;
    const chunks = packed.chunks;
    const ranges = packed.ranges;
    let start = 0;
    let end = 0;
    for (let c = 0; c < chunks; c++) {
      if (!this.visible[c]) continue;
      const slot = (layer * chunks + c) * 2;
      const count = ranges[slot + 1];
      if (count === 0) continue;
      const first = ranges[slot];
      if (first === end && end > start) {
        end += count;
      } else {
        if (end > start) gl.drawElements(gl.TRIANGLES, end - start, gl.UNSIGNED_INT, start * 4);
        start = first;
        end = first + count;
      }
    }
    if (end > start) gl.drawElements(gl.TRIANGLES, end - start, gl.UNSIGNED_INT, start * 4);
  }

  private drawProps(simple: boolean): void {
    const { gl } = this;
    const props = this.scene!.props;
    const chunks = props.cells;
    for (let k = 0; k < this.props.length; k++) {
      const kind = this.props[k];
      for (let lod = simple ? 1 : 0; lod < 2; lod++) {
        gl.bindVertexArray(kind.vaos[lod]);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
        let start = 0;
        let end = 0;
        const flush = () => {
          if (end <= start) return;
          gl.vertexAttribPointer(4, 4, gl.FLOAT, false, PROP_FLOATS * 4, start * PROP_FLOATS * 4);
          gl.vertexAttribPointer(5, 4, gl.FLOAT, false, PROP_FLOATS * 4, start * PROP_FLOATS * 4 + 16);
          gl.drawElementsInstanced(gl.TRIANGLES, kind.counts[lod], gl.UNSIGNED_INT, 0, end - start);
        };
        for (let c = 0; c < chunks; c++) {
          if (!this.propVisible[c]) continue;
          const near = !simple && this.distance[c] < kind.lodDistance ? 0 : 1;
          if (near !== lod) continue;
          const slot = (k * chunks + c) * 2;
          const count = props.ranges[slot + 1];
          if (count === 0) continue;
          const first = props.ranges[slot];
          if (first === end && end > start) {
            end += count;
          } else {
            flush();
            start = first;
            end = first + count;
          }
        }
        flush();
      }
    }
    gl.bindVertexArray(null);
  }
}
