/**
 * Tight glass-shape bounds and absorbed-primitive detection. Both are what keep a morph's last
 * frame identical to a resting single-rect surface, so they are checked against the field itself:
 * dense sampling must never find glass outside the box, and inside the claimed band the field
 * must equal the dominant primitive alone.
 *
 * SPDX-License-Identifier: MPL-2.0
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import type { GlassFieldState, GlassPrimitive } from '../src/contracts.ts'
import { extractFieldContourPath, formatRoundedRectPath } from '../src/contour.ts'
import {
  computeFieldBounds,
  computeFieldShapeBounds,
  computeRoundedBoxDistance,
  evaluateFieldDistance,
  findShapeDominantPrimitive,
} from '../src/sdf.ts'

const rect = (x: number, y: number, width: number, height: number, radius: number, id?: string): GlassPrimitive => ({
  id,
  center: { x: x + width / 2, y: y + height / 2 },
  size: { width, height },
  radius,
})

/** Deterministic PRNG so failures reproduce. */
function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

/** Samples a margin around the shape on a fine grid and returns the smallest field value outside `box`. */
function minFieldOutside(field: GlassFieldState, box: { x: number; y: number; width: number; height: number }): number {
  const scan = computeFieldBounds(field, Math.max(4, field.blendK))
  let min = Infinity
  const step = 0.25
  for (let y = scan.y; y <= scan.y + scan.height; y += step) {
    for (let x = scan.x; x <= scan.x + scan.width; x += step) {
      const inside = x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height
      if (inside) continue
      const d = evaluateFieldDistance(x, y, field)
      if (d < min) min = d
    }
  }
  return min
}

test('a single primitive yields exactly its own border box', () => {
  const field: GlassFieldState = { blendK: 28, primitives: [rect(10.4, 20.3, 120.6, 60.2, 22)] }
  const box = computeFieldShapeBounds(field)
  for (const [actual, expected] of [[box.x, 10.4], [box.y, 20.3], [box.width, 120.6], [box.height, 60.2]] as const) {
    assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`)
  }
})

test('an absorbed droplet adds no margin: the popover rest frame equals the panel box', () => {
  // Last opening frame of the popover preset: a 9px droplet resting about 39px inside the panel.
  const panel = rect(100.3, 50.6, 240.5, 300.25, 22, 'platter')
  const droplet = rect(139.36, 97.13, 9, 9, 4.5, 'droplet')
  const field: GlassFieldState = { blendK: 28, primitives: [panel, droplet] }
  const box = computeFieldShapeBounds(field)
  assert.ok(Math.abs(box.x - 100.3) < 1e-9 && Math.abs(box.y - 50.6) < 1e-9)
  assert.ok(Math.abs(box.width - 240.5) < 1e-9 && Math.abs(box.height - 300.25) < 1e-9)
})

test('the box always contains the blended shape, and is tight along unblended sides', () => {
  const random = rng(7)
  for (let iter = 0; iter < 160; iter++) {
    const count = 2 + Math.floor(random() * 3)
    const blendK = 4 + random() * 36
    const primitives: GlassPrimitive[] = []
    for (let i = 0; i < count; i++) {
      const w = 8 + random() * 60
      const h = 8 + random() * 60
      primitives.push(rect(random() * 90, random() * 90, w, h, random() * Math.min(w, h) * 0.5))
    }
    const field: GlassFieldState = { blendK, primitives }
    const box = computeFieldShapeBounds(field)
    assert.ok(minFieldOutside(field, box) >= -1e-9, `glass outside the box at iteration ${iter}`)
    const union = computeFieldBounds(field)
    assert.ok(box.x <= union.x && box.y <= union.y)
    assert.ok(box.x + box.width >= union.x + union.width && box.y + box.height >= union.y + union.height)
    assert.ok(box.width <= union.width + 2 * blendK && box.height <= union.height + 2 * blendK)
  }
})

test('two touching primitives still get the smin bulge where it reaches past the union', () => {
  const field: GlassFieldState = { blendK: 32, primitives: [rect(0, 0, 40, 40, 20), rect(44, 0, 40, 40, 20)] }
  const box = computeFieldShapeBounds(field)
  // Both tops are flush, so the neck can bulge upward by up to k / 4.
  assert.ok(box.y < 0 && box.y >= -8)
  assert.ok(minFieldOutside(field, box) >= -1e-9)
})

test('two primitives too far apart to blend get no bulge from aligned edges', () => {
  const far: GlassFieldState = { blendK: 20, primitives: [rect(-10, -10, 20, 20, 10), rect(990, -10, 20, 20, 10)] }
  const box = computeFieldShapeBounds(far)
  assert.deepEqual([box.x, box.y, box.width, box.height], [-10, -10, 1020, 20])

  // From a gap of k on the neck no longer reaches zero; just inside it the bulge is kept.
  for (const gap of [20, 19.5, 10]) {
    const field: GlassFieldState = { blendK: 20, primitives: [rect(0, 0, 40, 40, 20), rect(40 + gap, 0, 40, 40, 20)] }
    assert.ok(minFieldOutside(field, computeFieldShapeBounds(field)) >= -1e-9, `glass outside at gap ${gap}`)
  }
})

test('findShapeDominantPrimitive returns the single active primitive', () => {
  const only = rect(0, 0, 50, 30, 8)
  assert.equal(findShapeDominantPrimitive({ blendK: 20, primitives: [only, rect(5, 5, 0, 0, 0)] }), only)
  assert.equal(findShapeDominantPrimitive({ blendK: 20, primitives: [] }), null)
})

test('findShapeDominantPrimitive needs the inner primitive clear of the blend and the band', () => {
  const panel = rect(100, 50, 240, 300, 22, 'platter')
  const deep = rect(139, 97, 9, 9, 4.5, 'droplet')
  assert.equal(findShapeDominantPrimitive({ blendK: 28, primitives: [panel, deep] }, 30), panel)
  assert.equal(findShapeDominantPrimitive({ blendK: 28, primitives: [deep, panel] }, 30), panel)
  // Within reach of the bezel band or the blend, the droplet still shapes the lens.
  assert.equal(findShapeDominantPrimitive({ blendK: 28, primitives: [panel, deep] }, 45), null)
  const near = rect(120, 70, 9, 9, 4.5, 'droplet')
  assert.equal(findShapeDominantPrimitive({ blendK: 28, primitives: [panel, near] }, 0), null)
  // Three primitives are never collapsed.
  assert.equal(findShapeDominantPrimitive({ blendK: 28, primitives: [panel, deep, rect(200, 200, 9, 9, 4.5)] }), null)
})

test('a dominant primitive defines the field everywhere in its edge band and outside', () => {
  const random = rng(11)
  let checked = 0
  for (let iter = 0; iter < 400 && checked < 60; iter++) {
    const w = 80 + random() * 200
    const h = 80 + random() * 200
    const outer = rect(random() * 20, random() * 20, w, h, random() * Math.min(w, h) * 0.5)
    const s = 2 + random() * 30
    const inner = rect(
      outer.center.x - w / 2 + random() * (w - s),
      outer.center.y - h / 2 + random() * (h - s),
      s,
      s,
      random() * s * 0.5,
    )
    const blendK = random() * 40
    const band = random() * 40
    const field: GlassFieldState = { blendK, primitives: [inner, outer] }
    if (findShapeDominantPrimitive(field, band) !== outer) continue
    checked++
    const scan = computeFieldBounds(field, 12)
    for (let y = scan.y; y <= scan.y + scan.height; y += 0.5) {
      for (let x = scan.x; x <= scan.x + scan.width; x += 0.5) {
        const dOuter = computeRoundedBoxDistance(x, y, outer)
        if (dOuter < -band) continue
        const d = evaluateFieldDistance(x, y, field)
        assert.ok(Math.abs(d - dOuter) < 1e-9, `field differs from the outer primitive at (${x}, ${y})`)
      }
    }
  }
  assert.ok(checked >= 20, `only ${checked} absorbed configurations sampled`)
})

test('an absorbed primitive gets the analytic rounded-rect contour of its host', () => {
  const panel = rect(100.3, 50.6, 240.5, 300.25, 22)
  const field: GlassFieldState = { blendK: 28, primitives: [panel, rect(139.36, 97.13, 9, 9, 4.5)] }
  assert.equal(extractFieldContourPath(field, { x: 3, y: 4 }), formatRoundedRectPath(panel, { x: 3, y: 4 }))
})
