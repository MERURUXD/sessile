/**
 * Morph-to-rest hand-off on Chromium. A popover morphs on layer siblings (Route B3) and then rests
 * as a `backdropTarget: 'container'` surface painting its own border box. Its last morph frame
 * must sample and encode exactly what the resting surface does, or the edge visibly pops when the
 * animation ends: rim reflection, dispersion and blur all read backdrop pixels past the glass
 * edge, and Chromium only supplies those inside the sampling element's own box.
 *
 * Rects sit at fractional CSS offsets and run at fractional device scales, as on Windows display
 * scaling; regions are scaled to device pixels.
 *
 * SPDX-License-Identifier: MPL-2.0
 */

import { expect, test, type Page } from '@playwright/test'
import type { MountOptions, PrimitiveSpec } from '../fixtures/harness.ts'
import { openFixture, record, stableScreenshot, type Image, type Region } from './pixels.ts'

test.skip(({ browserName }) => browserName !== 'chromium', 'SVG backdrop refraction is Chromium-only')

/** A resting popover panel at a fractional offset, with a typical panel corner radius. */
const PANEL = { x: 240.4, y: 200.3, width: 320.6, height: 200.2, radius: 22 }
/**
 * The preset's last opening frame keeps its droplet merged about 39px inside the panel
 * (`0.125 * anchor + blendK + mergeRimFadeDepth` for a 36px anchor).
 */
const DROPLET = { x: PANEL.x + 43.5, y: PANEL.y + 51, width: 9, height: 9, radius: 4.5 }
const BLEND_K = 28
const LENS = { bezel: 30, strength: 1.32, ior: 1.5, profile: 'squircle', scaleMultiplier: 2.7 } as const
const MATERIAL = { rimReflection: 0.3, dispersion: 8, blur: 3, saturation: 1.6 }

/** Straight-edge bezel bands, 14px deep, where the rim reflection lands. */
const EDGE_BANDS: readonly Region[] = [
  { x: PANEL.x, y: PANEL.y + 70, width: 14, height: 60 },
  { x: PANEL.x + PANEL.width - 14, y: PANEL.y + 70, width: 14, height: 60 },
  { x: PANEL.x + 80, y: PANEL.y, width: 160, height: 14 },
  { x: PANEL.x + 80, y: PANEL.y + PANEL.height - 14, width: 160, height: 14 },
]

/** Mean and largest per-channel difference over `regions`, mapped to device pixels. */
function compare(a: Image, b: Image, regions: readonly Region[], dpr: number): { mean: number; max: number } {
  let sum = 0
  let count = 0
  let max = 0
  for (const r of regions) {
    const x1 = Math.ceil((r.x + r.width) * dpr)
    const y1 = Math.ceil((r.y + r.height) * dpr)
    for (let y = Math.floor(r.y * dpr); y < y1; y++) {
      for (let x = Math.floor(r.x * dpr); x < x1; x++) {
        const o = (y * a.width + x) * 4
        for (let c = 0; c < 3; c++) {
          const d = Math.abs(a.data[o + c]! - b.data[o + c]!)
          sum += d
          if (d > max) max = d
        }
        count += 3
      }
    }
  }
  return { mean: sum / count, max }
}

async function capture(page: Page, options: MountOptions, primitives: PrimitiveSpec[], blendK = 0): Promise<Image> {
  const id = await page.evaluate(
    async ({ options, primitives, blendK }) => {
      const id = window.harness.mount(options)
      await window.harness.render(id, primitives, { blendK, dpr: window.devicePixelRatio })
      return id
    },
    { options, primitives, blendK },
  )
  const shot = await stableScreenshot(page)
  await page.evaluate((id) => window.harness.dispose(id), id)
  await page.evaluate(() => window.harness.nextFrames(2))
  return shot
}

function morphFrame(
  page: Page,
  material: MountOptions['material'],
  refraction: MountOptions['refraction'] = LENS,
): Promise<Image> {
  const panel: PrimitiveSpec = {
    x: PANEL.x + PANEL.width / 2,
    y: PANEL.y + PANEL.height / 2,
    width: PANEL.width,
    height: PANEL.height,
    radius: PANEL.radius,
  }
  const droplet: PrimitiveSpec = {
    x: DROPLET.x + DROPLET.width / 2,
    y: DROPLET.y + DROPLET.height / 2,
    width: DROPLET.width,
    height: DROPLET.height,
    radius: DROPLET.radius,
  }
  return capture(page, { mode: 'refract', material, refraction }, [panel, droplet], BLEND_K)
}

function restingPanel(
  page: Page,
  material: MountOptions['material'],
  refraction: MountOptions['refraction'] = LENS,
): Promise<Image> {
  // Container fields are in the container's own padding box.
  const local: PrimitiveSpec = {
    x: PANEL.width / 2,
    y: PANEL.height / 2,
    width: PANEL.width,
    height: PANEL.height,
    radius: PANEL.radius,
  }
  return capture(page, { mode: 'refract', container: PANEL, material, refraction }, [local])
}

/** A white-text response under a bright, busy backdrop: film, table, blur and lens scale all engage. */
const LEGIBILITY: NonNullable<MountOptions['legibility']> = {
  foreground: [1, 1, 1],
  tier: 'legible',
  telemetry: { lumaHigh: 1, lumaLow: 0.5, channelHigh: 1, channelLow: 0.3, chroma: 0.9, detail: 0.5 },
}
const INTERIOR: Region = { x: PANEL.x + 80, y: PANEL.y + 40, width: 160, height: 120 }

/**
 * Drops the 2px of a band that touch the panel contour. A tinted veil's contour pixel differs
 * between the two paths with or without legibility: the container paints its background over
 * the border box, the morph veil through `clip-path: path()`, and Chromium antialiases them
 * differently. Everything inward of that pixel composites the same filter output.
 */
function insetFromContour(band: Region): Region {
  const inset = 2
  const touchesLeft = band.x <= PANEL.x
  const touchesRight = band.x + band.width >= PANEL.x + PANEL.width
  const touchesTop = band.y <= PANEL.y
  const touchesBottom = band.y + band.height >= PANEL.y + PANEL.height
  const x = band.x + (touchesLeft ? inset : 0)
  const y = band.y + (touchesTop ? inset : 0)
  return {
    x,
    y,
    width: band.width - (touchesLeft ? inset : 0) - (touchesRight ? inset : 0),
    height: band.height - (touchesTop ? inset : 0) - (touchesBottom ? inset : 0),
  }
}

/**
 * The resting panel resolves legibility itself; the morph layer is then rendered with that
 * surface's params while the resting container is hidden, as when a morph hands back to it.
 */
async function legibleHandoff(page: Page): Promise<{ rest: Image; morph: Image }> {
  const restId = await page.evaluate(
    async ({ panel, material, lens, legibility }) => {
      const id = window.harness.mount({ mode: 'refract', container: panel, material, refraction: lens, legibility })
      const local = { x: panel.width / 2, y: panel.height / 2, width: panel.width, height: panel.height, radius: panel.radius }
      await window.harness.render(id, [local], { dpr: window.devicePixelRatio })
      return id
    },
    { panel: PANEL, material: MATERIAL, lens: LENS, legibility: LEGIBILITY },
  )
  const rest = await stableScreenshot(page)
  await page.evaluate(
    async ({ restId, panel, droplet, blendK, material, lens }) => {
      await window.harness.setContainerStyle(restId, 'visibility', 'hidden')
      const id = window.harness.mount({ mode: 'refract', material, refraction: lens })
      const primitives = [
        { x: panel.x + panel.width / 2, y: panel.y + panel.height / 2, width: panel.width, height: panel.height, radius: panel.radius },
        { x: droplet.x + droplet.width / 2, y: droplet.y + droplet.height / 2, width: droplet.width, height: droplet.height, radius: droplet.radius },
      ]
      await window.harness.render(id, primitives, { blendK, dpr: window.devicePixelRatio, legibilityFrom: restId })
    },
    { restId, panel: PANEL, droplet: DROPLET, blendK: BLEND_K, material: MATERIAL, lens: LENS },
  )
  const morph = await stableScreenshot(page)
  await page.evaluate(() => window.harness.disposeAll())
  return { rest, morph }
}

for (const dpr of [1, 1.25, 1.5]) {
  test.describe(`device scale ${dpr}`, () => {
    test.use({ deviceScaleFactor: dpr })

    for (const source of ['outside', 'inside'] as const) {
      test(`the last morph frame matches the resting container along the rim (${source})`, async ({ page }) => {
        await openFixture(page)
        const lens = { ...LENS, rimReflectionSource: source }
        const morph = await morphFrame(page, MATERIAL, lens)
        const rest = await restingPanel(page, MATERIAL, lens)
        const noRim = await restingPanel(page, { ...MATERIAL, rimReflection: 0 }, lens)

        // Guard against a vacuous pass: the rim reflection must actually be painting the bands.
        expect(record('rim reflection vs none', compare(rest, noRim, EDGE_BANDS, dpr).mean)).toBeGreaterThan(2)

        const handoff = compare(morph, rest, EDGE_BANDS, dpr)
        record('hand-off mean', handoff.mean)
        // Both paths composite identical filter output; allow one level of rounding.
        expect(record('hand-off max', handoff.max)).toBeLessThanOrEqual(1)
      })
    }

    test('a morph frame following the resting legibility response matches it', async ({ page }) => {
      await openFixture(page)
      const plain = await restingPanel(page, MATERIAL)
      const { rest, morph } = await legibleHandoff(page)
      const regions = [...EDGE_BANDS.map(insetFromContour), INTERIOR]

      // Guard against a vacuous pass: legibility must visibly change the resting glass.
      expect(record('legibility vs none', compare(rest, plain, regions, dpr).mean)).toBeGreaterThan(4)

      const handoff = compare(morph, rest, regions, dpr)
      record('legible hand-off mean', handoff.mean)
      expect(record('legible hand-off max', handoff.max)).toBeLessThanOrEqual(1)
    })
  })
}

test.describe('device scale 1.25, separate droplets', () => {
  test.use({ deviceScaleFactor: 1.25 })

  test('dragging one droplet by sub-pixel steps leaves a stationary one untouched', async ({ page }) => {
    // The other side of the hand-off rule: a field of separate shapes keeps its sample box on the
    // device grid, or every sub-pixel drag step re-phases the sample under the droplet at rest.
    await openFixture(page)
    const id = await page.evaluate(() =>
      window.harness.mount({ mode: 'refract', material: { rimReflection: 0.3, dispersion: 4 } }),
    )
    const stationary: Region = { x: 470, y: 230, width: 140, height: 140 }
    const frames: Image[] = []
    for (const dx of [0, 0.4, 0.8, 1.3, 2.7]) {
      await page.evaluate(
        async ({ id, dx }) => {
          await window.harness.render(
            id,
            [
              { x: 260 + dx, y: 300, width: 120, height: 120, radius: 60 },
              { x: 540, y: 300, width: 120, height: 120, radius: 60 },
            ],
            { blendK: 24, dpr: window.devicePixelRatio },
          )
        },
        { id, dx },
      )
      frames.push(await stableScreenshot(page))
    }
    for (const frame of frames.slice(1)) {
      expect(record('stationary droplet change', compare(frame, frames[0]!, [stationary], 1.25).max)).toBeLessThanOrEqual(1)
    }
  })
})
