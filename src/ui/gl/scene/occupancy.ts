/**
 * Ground already taken by something built (stands, pits, huts, buildings, camera towers), on a
 * 4 m grid, so trees and buildings placed later keep clear of it.
 */
export class Occupancy {
  private readonly cells: Uint8Array;
  private readonly nx: number;
  private readonly nz: number;
  private readonly cell = 4;

  constructor(
    private readonly originX: number,
    private readonly originZ: number,
    width: number,
    depth: number,
  ) {
    this.nx = Math.ceil(width / this.cell) + 1;
    this.nz = Math.ceil(depth / this.cell) + 1;
    this.cells = new Uint8Array(this.nx * this.nz);
  }

  /** Marks a rectangle aligned with the plan direction (dx, dz), grown by `margin`. */
  stamp(x: number, z: number, dx: number, dz: number, halfLength: number, halfWidth: number, margin = 0): void {
    const a = halfLength + margin;
    const b = halfWidth + margin;
    const r = Math.hypot(a, b);
    const c = this.cell;
    for (let gz = Math.floor((z - r - this.originZ) / c); gz <= Math.ceil((z + r - this.originZ) / c); gz++) {
      if (gz < 0 || gz >= this.nz) continue;
      for (let gx = Math.floor((x - r - this.originX) / c); gx <= Math.ceil((x + r - this.originX) / c); gx++) {
        if (gx < 0 || gx >= this.nx) continue;
        const px = this.originX + gx * c - x;
        const pz = this.originZ + gz * c - z;
        if (Math.abs(px * dx + pz * dz) <= a + c / 2 && Math.abs(-px * dz + pz * dx) <= b + c / 2) this.cells[gz * this.nx + gx] = 1;
      }
    }
  }

  stampDisk(x: number, z: number, radius: number): void {
    this.stamp(x, z, 1, 0, radius, radius);
  }

  free(x: number, z: number): boolean {
    const gx = Math.round((x - this.originX) / this.cell);
    const gz = Math.round((z - this.originZ) / this.cell);
    if (gx < 0 || gz < 0 || gx >= this.nx || gz >= this.nz) return true;
    return this.cells[gz * this.nx + gx] === 0;
  }

  /** Whether a whole rectangle is free (tested on a lattice over it). */
  freeRect(x: number, z: number, dx: number, dz: number, halfLength: number, halfWidth: number): boolean {
    const steps = Math.max(1, Math.ceil(Math.max(halfLength, halfWidth) / 3));
    for (let a = -steps; a <= steps; a++) {
      for (let b = -steps; b <= steps; b++) {
        const u = (a / steps) * halfLength;
        const v = (b / steps) * halfWidth;
        if (!this.free(x + dx * u - dz * v, z + dz * u + dx * v)) return false;
      }
    }
    return true;
  }
}
