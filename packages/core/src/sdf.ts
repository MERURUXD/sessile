/**
 * Generic N-primitive rounded-box smooth-union (smin) signed distance field kernel.
 * Provides zero-allocation scalar hot paths, SoA preallocated buffers, lossless AABB
 * lower-bound pruning, and pair merge detection without host-specific semantics.
 *
 * SPDX-License-Identifier: MPL-2.0
 */

import type {
  GlassFieldState,
  GlassPrimitive,
  Point,
  Rect,
  SdfSample,
  SminSample,
} from './contracts.ts'

/** Minimum active primitive dimension threshold in CSS px. */
const MIN_ACTIVE_SIZE = 0.01

/** Threshold for degenerate normals and division-by-zero guards. */
const EPSILON = 1e-6

/** Default preallocated SoA capacity. */
const DEFAULT_PREPARED_CAPACITY = 16

/**
 * Preallocated Structure-of-Arrays (SoA) glass field for high-frequency per-frame sampling.
 * Stores all numeric fields in compact Float64Arrays to avoid GC pressure at 60/120fps.
 */
export interface PreparedField {
  count: number
  capacity: number
  blendK: number
  cx: Float64Array
  cy: Float64Array
  halfW: Float64Array
  halfH: Float64Array
  radius: Float64Array
  innerW: Float64Array
  innerH: Float64Array
  minX: Float64Array
  maxX: Float64Array
  minY: Float64Array
  maxY: Float64Array
}

/** Merge state between two primitives. */
export interface PairMergeStatus {
  mergeDepth: number
  isMerged: boolean
  rimOpacity: number
}

function clamp(value: number, min: number, max: number): number {
  if (max <= min) return min
  return value < min ? min : value > max ? max : value
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function normalizeOrFallback(vx: number, vy: number, fbX: number, fbY: number): Point {
  const len = Math.hypot(vx, vy)
  if (len <= EPSILON) {
    const fbLen = Math.hypot(fbX, fbY)
    return fbLen > EPSILON ? { x: fbX / fbLen, y: fbY / fbLen } : { x: 0, y: -1 }
  }
  return { x: vx / len, y: vy / len }
}

function isPreparedField(fieldOrPrepared: GlassFieldState | PreparedField): fieldOrPrepared is PreparedField {
  return 'cx' in fieldOrPrepared
}

function isActivePrimitive(shape: GlassPrimitive): boolean {
  return shape.size.width > MIN_ACTIVE_SIZE && shape.size.height > MIN_ACTIVE_SIZE
}

/** Shared scratch buffer for zero-GC evaluation when given a raw GlassFieldState. */
const scratchPreparedField: PreparedField = createPreparedField(DEFAULT_PREPARED_CAPACITY)

/**
 * Creates a preallocated SoA field buffer with the given initial capacity.
 */
export function createPreparedField(capacity = DEFAULT_PREPARED_CAPACITY): PreparedField {
  const cap = Math.max(1, Math.floor(capacity))
  return {
    count: 0,
    capacity: cap,
    blendK: 0,
    cx: new Float64Array(cap),
    cy: new Float64Array(cap),
    halfW: new Float64Array(cap),
    halfH: new Float64Array(cap),
    radius: new Float64Array(cap),
    innerW: new Float64Array(cap),
    innerH: new Float64Array(cap),
    minX: new Float64Array(cap),
    maxX: new Float64Array(cap),
    minY: new Float64Array(cap),
    maxY: new Float64Array(cap),
  }
}

function ensurePreparedCapacity(prepared: PreparedField, needed: number): void {
  if (needed <= prepared.capacity) {
    return
  }
  let nextCap = Math.max(1, prepared.capacity)
  while (nextCap < needed) {
    nextCap *= 2
  }
  prepared.capacity = nextCap
  prepared.cx = new Float64Array(nextCap)
  prepared.cy = new Float64Array(nextCap)
  prepared.halfW = new Float64Array(nextCap)
  prepared.halfH = new Float64Array(nextCap)
  prepared.radius = new Float64Array(nextCap)
  prepared.innerW = new Float64Array(nextCap)
  prepared.innerH = new Float64Array(nextCap)
  prepared.minX = new Float64Array(nextCap)
  prepared.maxX = new Float64Array(nextCap)
  prepared.minY = new Float64Array(nextCap)
  prepared.maxY = new Float64Array(nextCap)
}

/**
 * Packs active primitives from `GlassFieldState` into a SoA `PreparedField`,
 * doubling capacity when needed.
 */
export function prepareField(field: GlassFieldState, out?: PreparedField): PreparedField {
  const target = out ?? createPreparedField(Math.max(DEFAULT_PREPARED_CAPACITY, field.primitives.length))
  const primitives = field.primitives
  const total = primitives.length

  let activeCount = 0
  for (let i = 0; i < total; i++) {
    if (isActivePrimitive(primitives[i]!)) {
      activeCount++
    }
  }

  ensurePreparedCapacity(target, activeCount)

  const cxArr = target.cx
  const cyArr = target.cy
  const halfWArr = target.halfW
  const halfHArr = target.halfH
  const radiusArr = target.radius
  const innerWArr = target.innerW
  const innerHArr = target.innerH
  const minXArr = target.minX
  const maxXArr = target.maxX
  const minYArr = target.minY
  const maxYArr = target.maxY

  let writeIdx = 0
  for (let i = 0; i < total; i++) {
    const p = primitives[i]!
    if (!isActivePrimitive(p)) {
      continue
    }
    const cx = p.center.x
    const cy = p.center.y
    const halfW = p.size.width * 0.5
    const halfH = p.size.height * 0.5
    const r = Math.max(0, Math.min(p.radius, halfW, halfH))

    cxArr[writeIdx] = cx
    cyArr[writeIdx] = cy
    halfWArr[writeIdx] = halfW
    halfHArr[writeIdx] = halfH
    radiusArr[writeIdx] = r
    innerWArr[writeIdx] = halfW - r
    innerHArr[writeIdx] = halfH - r
    minXArr[writeIdx] = cx - halfW
    maxXArr[writeIdx] = cx + halfW
    minYArr[writeIdx] = cy - halfH
    maxYArr[writeIdx] = cy + halfH
    writeIdx++
  }

  target.count = writeIdx
  target.blendK = field.blendK
  return target
}

/**
 * Zero-allocation scalar hot path: signed distance from `(pointX, pointY)`
 * to an axis-aligned rounded rectangle.
 */
export function computeRoundedBoxDistance(
  pointX: number,
  pointY: number,
  shape: GlassPrimitive,
): number {
  const halfW = Math.max(0, shape.size.width * 0.5)
  const halfH = Math.max(0, shape.size.height * 0.5)
  const r = Math.max(0, Math.min(shape.radius, halfW, halfH))
  const qx = Math.abs(pointX - shape.center.x) - halfW + r
  const qy = Math.abs(pointY - shape.center.y) - halfH + r
  const ox = qx > 0 ? qx : 0
  const oy = qy > 0 ? qy : 0
  return Math.hypot(ox, oy) + Math.min(qx > qy ? qx : qy, 0) - r
}

/**
 * Computes the exact signed distance and outward unit normal from `point`
 * to an axis-aligned rounded rectangle.
 */
export function computeRoundedBoxSdf(point: Point, shape: GlassPrimitive): SdfSample {
  const halfW = Math.max(0, shape.size.width * 0.5)
  const halfH = Math.max(0, shape.size.height * 0.5)
  const r = Math.max(0, Math.min(shape.radius, halfW, halfH))

  const dx = point.x - shape.center.x
  const dy = point.y - shape.center.y
  const sx = dx < 0 ? -1 : 1
  const sy = dy < 0 ? -1 : 1

  const qx = Math.abs(dx) - halfW + r
  const qy = Math.abs(dy) - halfH + r

  const ox = qx > 0 ? qx : 0
  const oy = qy > 0 ? qy : 0
  const outsideDist = Math.hypot(ox, oy)
  const insideDist = Math.min(qx > qy ? qx : qy, 0)
  const distance = outsideDist + insideDist - r

  let normal: Point
  if (outsideDist > EPSILON) {
    normal = {
      x: sx * (ox / outsideDist),
      y: sy * (oy / outsideDist),
    }
  } else if (qx > qy) {
    normal = { x: sx, y: 0 }
  } else if (qy > qx) {
    normal = { x: 0, y: sy }
  } else if (Math.abs(dx) > EPSILON || Math.abs(dy) > EPSILON) {
    normal = { x: sx * Math.SQRT1_2, y: sy * Math.SQRT1_2 }
  } else {
    normal = { x: 0, y: -1 }
  }

  return { distance, normal }
}

/**
 * Computes the quadratic polynomial smooth-minimum (`smin`) scalar distance.
 */
export function computeSminDistance(distA: number, distB: number, k: number): number {
  if (k <= EPSILON) {
    return distA <= distB ? distA : distB
  }
  const h = clamp(0.5 + (0.5 * (distB - distA)) / k, 0, 1)
  return lerp(distB, distA, h) - k * h * (1 - h)
}

/**
 * Computes the quadratic polynomial `smin` union with smooth normal blending and normalization.
 */
export function computeSmin(
  distA: number,
  distB: number,
  normalA: Point,
  normalB: Point,
  k: number,
): SminSample {
  if (k <= EPSILON) {
    if (distA <= distB) {
      return {
        distance: distA,
        normal: normalizeOrFallback(normalA.x, normalA.y, 0, -1),
        blendH: 1,
      }
    }
    return {
      distance: distB,
      normal: normalizeOrFallback(normalB.x, normalB.y, 0, -1),
      blendH: 0,
    }
  }

  const blendH = clamp(0.5 + (0.5 * (distB - distA)) / k, 0, 1)
  const distance = lerp(distB, distA, blendH) - k * blendH * (1 - blendH)
  const blendedX = lerp(normalB.x, normalA.x, blendH)
  const blendedY = lerp(normalB.y, normalA.y, blendH)
  const fb = blendH >= 0.5 ? normalA : normalB
  const normal = normalizeOrFallback(blendedX, blendedY, fb.x, fb.y)

  return { distance, normal, blendH }
}

/**
 * Computes the combined axis-aligned bounding box of all active primitives
 * (`size.width > 0.01 && size.height > 0.01`), expanded by `padding`.
 * Returns `{ x: 0, y: 0, width: 0, height: 0 }` when no primitive is active.
 */
export function computeFieldBounds(field: GlassFieldState, padding = 0): Rect {
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let hasActive = false

  const primitives = field.primitives
  for (let i = 0; i < primitives.length; i++) {
    const p = primitives[i]!
    if (!isActivePrimitive(p)) {
      continue
    }
    const halfW = p.size.width * 0.5
    const halfH = p.size.height * 0.5
    const pMinX = p.center.x - halfW
    const pMaxX = p.center.x + halfW
    const pMinY = p.center.y - halfH
    const pMaxY = p.center.y + halfH

    if (pMinX < minX) minX = pMinX
    if (pMaxX > maxX) maxX = pMaxX
    if (pMinY < minY) minY = pMinY
    if (pMaxY > maxY) maxY = pMaxY
    hasActive = true
  }

  if (!hasActive) {
    return { x: 0, y: 0, width: 0, height: 0 }
  }

  return {
    x: minX - padding,
    y: minY - padding,
    width: Math.max(0, maxX - minX + padding * 2),
    height: Math.max(0, maxY - minY + padding * 2),
  }
}

/**
 * Computes the tight upper bound `u_n` on cumulative quadratic `smin` outward dilation
 * (in multiples of `blendK`) for `count` primitives via the recurrence
 * `u_1 = 0`, `u_{n+1} = (1 + u_n)^2 / 4 < 1`.
 */
export function computeMaxSminDilationFactor(count: number): number {
  if (count <= 1) {
    return 0
  }
  let u = 0
  for (let i = 1; i < count; i++) {
    u = (1 + u) * (1 + u) * 0.25
  }
  return u
}

/**
 * Outward reach of the `smin` bulge past one side of the active primitives' union box, given
 * `gap`: how far the second-outermost primitive edge on that side lies inside the outermost one.
 *
 * Every primitive distance at a point `d` px beyond that side is at least `d`, and at least
 * `gap + d` for all primitives but the outermost. For two primitives the quadratic `smin`
 * subtracts `(k - |dA - dB|)^2 / 4k`, which bounds the bulge by `(k - gap)^2 / 4k`: continuous
 * in `gap` and exactly zero once the second edge lies `k` inside, so a primitive absorbed deep
 * inside another adds nothing. For more primitives the cumulative dilation `u_n * k` applies
 * whenever any other edge lies within `(1 + u_n + u_{n-1}) * k`, past which neither a direct
 * blend with the outermost primitive nor the others' own merged bulge can reach the side.
 */
function sminSideBulge(gap: number, count: number, k: number): number {
  if (count === 2) {
    return gap < k ? ((k - gap) * (k - gap)) / (4 * k) : 0
  }
  const un = computeMaxSminDilationFactor(count)
  const reach = (1 + un + computeMaxSminDilationFactor(count - 1)) * k
  return gap < reach ? un * k : 0
}

/**
 * Euclidean distance between two primitives' border boxes. Outside both, `smin` subtracts
 * `(k - d)^2 / 4k` from `min(dA, dB) >= (s - d) / 2`, where `d = |dA - dB|` and `s` is this
 * separation; that stays non-negative for every `d` once `s >= k`, so such a pair never bridges
 * or bulges.
 */
function boxSeparation(a: GlassPrimitive, b: GlassPrimitive): number {
  const dx = Math.abs(a.center.x - b.center.x) - (a.size.width + b.size.width) * 0.5
  const dy = Math.abs(a.center.y - b.center.y) - (a.size.height + b.size.height) * 0.5
  return Math.hypot(dx > 0 ? dx : 0, dy > 0 ? dy : 0)
}

/**
 * Computes a tight axis-aligned box around the field's glass shape (its zero isosurface):
 * the active primitives' union box, extended per side only by the `smin` bulge that can
 * actually reach past it. Unlike `computeFieldBounds(field, blendK)`, a single primitive, or
 * one primitive with the others blended in well inside it, yields its own border box exactly.
 * Two primitives too far apart to blend yield their plain union box. With three or more the
 * per-side bulge is a conservative bound that ignores separation on the other axis.
 * Returns `{ x: 0, y: 0, width: 0, height: 0 }` when no primitive is active.
 */
export function computeFieldShapeBounds(field: GlassFieldState): Rect {
  let count = 0
  let first: GlassPrimitive | null = null
  let second: GlassPrimitive | null = null
  // Outermost and second-outermost edge per side, as outward coordinates (-x, +x, -y, +y).
  let l1 = -Infinity
  let l2 = -Infinity
  let r1 = -Infinity
  let r2 = -Infinity
  let t1 = -Infinity
  let t2 = -Infinity
  let b1 = -Infinity
  let b2 = -Infinity

  const primitives = field.primitives
  for (let i = 0; i < primitives.length; i++) {
    const p = primitives[i]!
    if (!isActivePrimitive(p)) {
      continue
    }
    count++
    if (first === null) {
      first = p
    } else if (second === null) {
      second = p
    }
    const halfW = p.size.width * 0.5
    const halfH = p.size.height * 0.5
    const left = -(p.center.x - halfW)
    const right = p.center.x + halfW
    const top = -(p.center.y - halfH)
    const bottom = p.center.y + halfH
    if (left > l1) {
      l2 = l1
      l1 = left
    } else if (left > l2) {
      l2 = left
    }
    if (right > r1) {
      r2 = r1
      r1 = right
    } else if (right > r2) {
      r2 = right
    }
    if (top > t1) {
      t2 = t1
      t1 = top
    } else if (top > t2) {
      t2 = top
    }
    if (bottom > b1) {
      b2 = b1
      b1 = bottom
    } else if (bottom > b2) {
      b2 = bottom
    }
  }

  if (count === 0) {
    return { x: 0, y: 0, width: 0, height: 0 }
  }

  const k = field.blendK
  const blended =
    count >= 2 && k > EPSILON && !(count === 2 && boxSeparation(first!, second!) >= k)
  const padL = blended ? sminSideBulge(l1 - l2, count, k) : 0
  const padR = blended ? sminSideBulge(r1 - r2, count, k) : 0
  const padT = blended ? sminSideBulge(t1 - t2, count, k) : 0
  const padB = blended ? sminSideBulge(b1 - b2, count, k) : 0

  const minX = -l1 - padL
  const minY = -t1 - padT
  return {
    x: minX,
    y: minY,
    width: Math.max(0, r1 + padR - minX),
    height: Math.max(0, b1 + padB - minY),
  }
}

/** `1 - 1/sqrt(2)`: how far a rounded corner's 45 degree point sits inside its box, per unit radius. */
const CORNER_INSET = 1 - Math.SQRT1_2

/**
 * Returns the one primitive that alone defines the field wherever its signed distance is at
 * least `-depth`: the glass shape itself plus a `depth` px band inside its edge. That is the
 * single active primitive, or, for exactly two, the outer one when the inner one sits so deep
 * inside it that `smin` never blends there. Returns `null` otherwise.
 *
 * Renderers use it to treat a primitive absorbed into another (a popover's droplet resting
 * inside its panel) exactly like the panel alone: the same analytic contour and the same lens
 * encoding a resting single-rect surface uses, so the last frame of a morph and the resting
 * glass cannot differ.
 *
 * With `m` the smallest inset of the inner box `B` from the outer box `A`, a point at depth
 * `delta <= m` behind a straight edge of `A` has `dB >= m - delta` and `dA = -delta`, so
 * `dB - dA >= m`; behind a corner of radius `r` the bound loosens by `CORNER_INSET * r`. `smin`
 * returns `dA` unchanged when `dB - dA >= k`, outside `A` included, and the straight-edge bound
 * holds across the whole band while `m` also covers its depth at edges and corners.
 */
export function findShapeDominantPrimitive(field: GlassFieldState, depth = 0): GlassPrimitive | null {
  let first: GlassPrimitive | null = null
  let second: GlassPrimitive | null = null
  const primitives = field.primitives
  for (let i = 0; i < primitives.length; i++) {
    const p = primitives[i]!
    if (!isActivePrimitive(p)) {
      continue
    }
    if (first === null) {
      first = p
    } else if (second === null) {
      second = p
    } else {
      return null
    }
  }
  if (first === null || second === null) {
    return first
  }
  const k = Math.max(0, field.blendK)
  const band = Math.max(0, depth)
  if (absorbs(first, second, k, band)) return first
  if (absorbs(second, first, k, band)) return second
  return null
}

function absorbs(outer: GlassPrimitive, inner: GlassPrimitive, k: number, band: number): boolean {
  const outerHalfW = outer.size.width * 0.5
  const outerHalfH = outer.size.height * 0.5
  const innerHalfW = inner.size.width * 0.5
  const innerHalfH = inner.size.height * 0.5
  const inset = Math.min(
    inner.center.x - innerHalfW - (outer.center.x - outerHalfW),
    outer.center.x + outerHalfW - (inner.center.x + innerHalfW),
    inner.center.y - innerHalfH - (outer.center.y - outerHalfH),
    outer.center.y + outerHalfH - (inner.center.y + innerHalfH),
  )
  const radius = Math.max(0, Math.min(outer.radius, outerHalfW, outerHalfH))
  const cornerReach = CORNER_INSET * radius
  return inset >= band && inset >= cornerReach + Math.SQRT1_2 * band && inset >= k + cornerReach
}

/**
 * Detects full absorption of primitive `b` into `a` by probing `b`'s four corners
 * against `a`'s SDF, returning the merge depth and rim opacity weight.
 */
export function computePairMergeStatus(
  a: GlassPrimitive,
  b: GlassPrimitive,
  blendK: number,
  fadeDepth = 8,
): PairMergeStatus {
  if (b.size.width <= 0 || b.size.height <= 0) {
    return {
      mergeDepth: fadeDepth,
      isMerged: true,
      rimOpacity: 1,
    }
  }

  const hw = b.size.width * 0.5
  const hh = b.size.height * 0.5
  const dTL = computeRoundedBoxDistance(b.center.x - hw, b.center.y - hh, a)
  const dTR = computeRoundedBoxDistance(b.center.x + hw, b.center.y - hh, a)
  const dBL = computeRoundedBoxDistance(b.center.x - hw, b.center.y + hh, a)
  const dBR = computeRoundedBoxDistance(b.center.x + hw, b.center.y + hh, a)
  const maxCornerDist = Math.max(dTL, dTR, dBL, dBR)

  const mergeDepth = -maxCornerDist - blendK
  const isMerged = mergeDepth >= 0
  const rimOpacity = isMerged
    ? fadeDepth > 0
      ? clamp(mergeDepth / fadeDepth, 0, 1)
      : 1
    : 0

  return { mergeDepth, isMerged, rimOpacity }
}

/** Evaluates the scalar signed distance to the `i`-th active primitive from SoA fields. */
function evalPreparedPrimitiveDistance(
  pointX: number,
  pointY: number,
  prepared: PreparedField,
  i: number,
): number {
  const qx = Math.abs(pointX - prepared.cx[i]!) - prepared.innerW[i]!
  const qy = Math.abs(pointY - prepared.cy[i]!) - prepared.innerH[i]!
  const ox = qx > 0 ? qx : 0
  const oy = qy > 0 ? qy : 0
  const out = ox > 0 ? (oy > 0 ? Math.hypot(ox, oy) : ox) : oy
  const maxQ = qx > qy ? qx : qy
  return out + (maxQ < 0 ? maxQ : 0) - prepared.radius[i]!
}

/**
 * Exact signed distance lower bound to the `i`-th primitive's AABB.
 * Since a rounded box is a subset of its AABB, `d_i >= lb` holds everywhere.
 */
function evalPreparedAabbLowerBound(
  pointX: number,
  pointY: number,
  prepared: PreparedField,
  i: number,
): number {
  const dx = Math.abs(pointX - prepared.cx[i]!) - prepared.halfW[i]!
  const dy = Math.abs(pointY - prepared.cy[i]!) - prepared.halfH[i]!
  if (dx > 0 || dy > 0) {
    const ox = dx > 0 ? dx : 0
    const oy = dy > 0 ? dy : 0
    return ox > 0 ? (oy > 0 ? Math.hypot(ox, oy) : ox) : oy
  }
  // Inside the AABB, return the signed interior bound max(dx, dy) <= 0 so comparisons against negative (accDist + k) never falsely prune.
  return dx > dy ? dx : dy
}

/**
 * Evaluates the scalar signed distance of an N-primitive glass field at `(pointX, pointY)`
 * on a zero-allocation hot path, using lossless AABB lower-bound pruning for `N >= 3`.
 */
export function evaluateFieldDistance(
  pointX: number,
  pointY: number,
  fieldOrPrepared: GlassFieldState | PreparedField,
  blendK?: number,
): number {
  const prepared = isPreparedField(fieldOrPrepared)
    ? fieldOrPrepared
    : prepareField(fieldOrPrepared, scratchPreparedField)
  const count = prepared.count

  if (count === 0) {
    return Infinity
  }

  if (count === 1) {
    return evalPreparedPrimitiveDistance(pointX, pointY, prepared, 0)
  }

  const k = blendK ?? prepared.blendK

  if (count === 2) {
    const d0 = evalPreparedPrimitiveDistance(pointX, pointY, prepared, 0)
    const d1 = evalPreparedPrimitiveDistance(pointX, pointY, prepared, 1)
    return computeSminDistance(d0, d1, k)
  }

  let accDist = evalPreparedPrimitiveDistance(pointX, pointY, prepared, 0)

  if (k <= EPSILON) {
    for (let i = 1; i < count; i++) {
      const lb = evalPreparedAabbLowerBound(pointX, pointY, prepared, i)
      if (lb >= accDist) {
        continue
      }
      const di = evalPreparedPrimitiveDistance(pointX, pointY, prepared, i)
      if (di < accDist) {
        accDist = di
      }
    }
    return accDist
  }

  const inv2K = 0.5 / k
  for (let i = 1; i < count; i++) {
    const lb = evalPreparedAabbLowerBound(pointX, pointY, prepared, i)
    if (lb >= accDist + k) {
      continue
    }
    const di = evalPreparedPrimitiveDistance(pointX, pointY, prepared, i)
    let h = 0.5 + (di - accDist) * inv2K
    if (h <= 0) {
      accDist = di
    } else if (h < 1) {
      accDist = di + (accDist - di) * h - k * h * (1 - h)
    }
  }

  return accDist
}

/**
 * Evaluates the exact signed distance and outward unit normal of an N-primitive glass field
 * at `point`, using `N=0/1/2` fast paths and lossless AABB lower-bound pruning for `N >= 3`.
 */
export function evaluateFieldSdf(
  point: Point,
  fieldOrPrepared: GlassFieldState | PreparedField,
  blendK?: number,
): SdfSample {
  const prepared = isPreparedField(fieldOrPrepared)
    ? fieldOrPrepared
    : prepareField(fieldOrPrepared, scratchPreparedField)
  const count = prepared.count

  if (count === 0) {
    return { distance: Infinity, normal: { x: 0, y: -1 } }
  }

  const px = point.x
  const py = point.y
  const k = blendK ?? prepared.blendK
  const hardMin = k <= EPSILON
  const inv2K = hardMin ? 0 : 0.5 / k

  let accDist = 0
  let accNx = 0
  let accNy = -1

  for (let i = 0; i < count; i++) {
    if (i > 0 && count >= 3) {
      const lb = evalPreparedAabbLowerBound(px, py, prepared, i)
      if (hardMin ? lb >= accDist : lb >= accDist + k) {
        continue
      }
    }

    const dx = px - prepared.cx[i]!
    const dy = py - prepared.cy[i]!
    const sx = dx < 0 ? -1 : 1
    const sy = dy < 0 ? -1 : 1
    const qx = Math.abs(dx) - prepared.innerW[i]!
    const qy = Math.abs(dy) - prepared.innerH[i]!
    const ox = qx > 0 ? qx : 0
    const oy = qy > 0 ? qy : 0
    const outsideDist = Math.hypot(ox, oy)
    const insideDist = Math.min(qx > qy ? qx : qy, 0)
    const di = outsideDist + insideDist - prepared.radius[i]!

    let nix = 0
    let niy = -1
    if (outsideDist > EPSILON) {
      nix = sx * (ox / outsideDist)
      niy = sy * (oy / outsideDist)
    } else if (qx > qy) {
      nix = sx
      niy = 0
    } else if (qy > qx) {
      nix = 0
      niy = sy
    } else if (Math.abs(dx) > EPSILON || Math.abs(dy) > EPSILON) {
      nix = sx * Math.SQRT1_2
      niy = sy * Math.SQRT1_2
    }

    if (i === 0) {
      accDist = di
      accNx = nix
      accNy = niy
      continue
    }

    if (hardMin) {
      if (di < accDist) {
        accDist = di
        accNx = nix
        accNy = niy
      }
      continue
    }

    const h = clamp(0.5 + (di - accDist) * inv2K, 0, 1)
    if (h >= 1) {
      continue
    }
    if (h <= 0) {
      accDist = di
      accNx = nix
      accNy = niy
      continue
    }

    accDist = di + (accDist - di) * h - k * h * (1 - h)
    const bx = nix + (accNx - nix) * h
    const by = niy + (accNy - niy) * h
    const bLen = Math.hypot(bx, by)
    if (bLen > EPSILON) {
      accNx = bx / bLen
      accNy = by / bLen
    } else if (h < 0.5) {
      const fbLen = Math.hypot(nix, niy)
      if (fbLen > EPSILON) {
        accNx = nix / fbLen
        accNy = niy / fbLen
      } else {
        accNx = 0
        accNy = -1
      }
    }
  }

  return {
    distance: accDist,
    normal: { x: accNx, y: accNy },
  }
}
