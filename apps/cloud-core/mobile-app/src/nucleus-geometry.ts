export const SPHERE_COUNT = 32768
export const SPHERE_RADIUS = .0054
export const MORPH_DURATION = 2.4
export const isOrbitShape = (shape: number) => shape < 4 || shape === 7
export type NucleusShape = { positions: Float32Array; colors: Float32Array }
const linear = (v: number) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4

export function decodeNucleusAtlas(buffer: ArrayBuffer): NucleusShape[] {
  const data = new DataView(buffer)
  if (buffer.byteLength !== 16 + 8 * SPHERE_COUNT * 10 || data.getUint32(0) !== 0x4e554333
    || data.getUint32(4, true) !== SPHERE_COUNT || data.getUint32(8, true) !== 8 || data.getUint32(12, true) !== 10) throw new Error('Invalid nucleus geometry')
  return Array.from({ length: 8 }, (_, shape) => {
    const positions = new Float32Array(SPHERE_COUNT * 3), colors = new Float32Array(SPHERE_COUNT * 3)
    for (let i = 0; i < SPHERE_COUNT; i++) {
      const k = 16 + (shape * SPHERE_COUNT + i) * 10, p = i * 3
      positions[p] = (data.getUint16(k, true) / 65535 - .5) * 2.7
      positions[p + 1] = (.5 - data.getUint16(k + 2, true) / 65535) * 2.4
      positions[p + 2] = data.getInt16(k + 4, true) / 32767 * 1.5
      for (let c = 0; c < 3; c++) colors[p + c] = linear(data.getUint8(k + 6 + c) / 255)
    }
    return { positions, colors }
  })
}

export class NucleusMotion {
  readonly positions = new Float32Array(SPHERE_COUNT * 3)
  readonly colors = new Float32Array(SPHERE_COUNT * 3)
  private start = new Float32Array(SPHERE_COUNT * 3)
  private startColors = new Float32Array(SPHERE_COUNT * 3)
  shape = -1
  changedAt = 0
  constructor(readonly shapes: NucleusShape[]) {}
  choose(shape: number, phase: number, immediate = false) {
    if (shape === this.shape) return
    const first = this.shape < 0 || immediate
    this.start.set(this.positions); this.startColors.set(this.colors)
    this.changedAt = first ? phase - MORPH_DURATION : phase
    this.shape = shape
    if (first) { this.positions.set(this.shapes[shape].positions); this.colors.set(this.shapes[shape].colors) }
  }
  update(phase: number, energy = 0) {
    const elapsed = Math.max(0, phase - this.changedAt), t = Math.min(1, elapsed / MORPH_DURATION)
    const eased = t * t * t * (10 + t * (-15 + 6 * t))
    const bow = Math.sin(eased * Math.PI) * .14
    const target = this.shapes[this.shape]
    // Very slow circulation inside the tilted orbital plane preserves the
    // reference's diagonal silhouette instead of spinning the entire picture.
    const angle = isOrbitShape(this.shape) ? -Math.max(0, elapsed - MORPH_DURATION) * (this.shape === 2 ? .026 : .018) : 0
    const c = Math.cos(angle), s = Math.sin(angle), tilt = this.shape === 2 ? .85 : .48
    const expansion = 1 + energy * .025 * eased
    for (let i = 0; i < SPHERE_COUNT; i++) {
      const p = i * 3
      let x = target.positions[p], y = target.positions[p + 1], z = target.positions[p + 2]
      if (angle) {
        const u = x * .9165 + y * .4, v = -x * .4 + y * .9165
        const u2 = c * u - s * v / tilt, v2 = (s * u + c * v / tilt) * tilt
        x = u2 * .9165 - v2 * .4; y = u2 * .4 + v2 * .9165
        z += (v2 - v) * (this.shape === 2 ? .36 : 1.35)
      }
      if (t < 1) {
        const dx = x - this.start[p], dy = y - this.start[p + 1]
        // A shallow clockwise arc between nearby positions, no full revolutions.
        x = this.start[p] + dx * eased - dy * bow
        y = this.start[p + 1] + dy * eased + dx * bow
        z = this.start[p + 2] + (z - this.start[p + 2]) * eased
      }
      this.positions[p] = x * expansion; this.positions[p + 1] = y * expansion; this.positions[p + 2] = z * expansion
      for (let channel = 0; channel < 3; channel++) this.colors[p + channel] = t < 1
        ? this.startColors[p + channel] + (target.colors[p + channel] - this.startColors[p + channel]) * eased
        : target.colors[p + channel]
    }
  }
}
