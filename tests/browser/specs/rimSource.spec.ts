/**
 * Rim reflection source on a `backdropTarget: 'container'` surface in Chromium. A backdrop filter
 * only receives the backdrop inside its element's box (mirrored past the edge), so an outward
 * sample cannot reach the page around the glass. `rimReflectionSource: 'inside'` reflects the
 * backdrop just inside the bezel instead, across the whole rim band.
 *
 * The `zones` backdrop is red outside the pane, a neutral 12px band along its edge and blue
 * further in, so the hue on the rim tells which side was sampled.
 *
 * SPDX-License-Identifier: MPL-2.0
 */

import { expect, test, type Page } from '@playwright/test'
import type { MountOptions } from '../fixtures/harness.ts'
import { CENTER, OUTSIDE_CORNERS } from './geometry.ts'
import {
  blueShift,
  meanDiff,
  meanDiffOver,
  openFixture,
  record,
  stableScreenshot,
  type Image,
  type Region,
} from './pixels.ts'

test.skip(({ browserName }) => browserName !== 'chromium', 'SVG backdrop refraction is Chromium-only')

const BOX = { x: 240, y: 200, width: 320, height: 200, radius: 48 }
/** Field coordinates are in the container's own padding box. */
const LOCAL = { x: 160, y: 100, width: 320, height: 200, radius: 48 }
const RIM = 0.6

/** Bands along the four straight edges, `depth` px deep and `inset` px in from the contour. */
function bands(depth: number, inset: number): Region[] {
  return [
    { x: BOX.x + inset, y: 270, width: depth, height: 60 },
    { x: BOX.x + BOX.width - inset - depth, y: 270, width: depth, height: 60 },
    { x: 340, y: BOX.y + inset, width: 120, height: depth },
    { x: 340, y: BOX.y + BOX.height - inset - depth, width: 120, height: depth },
  ]
}
/** The outermost rim pixels, and the band behind them that only an inward sample covers. */
const OUTER_RIM = bands(3, 0)
const INNER_RIM = bands(6, 3)

function hue(image: Image, regions: readonly Region[]): number {
  return regions.reduce((sum, r) => sum + blueShift(image, r), 0) / regions.length
}

async function capture(page: Page, options: MountOptions): Promise<{ image: Image; region: string[] }> {
  const id = await page.evaluate(
    async ({ options, local }) => {
      const id = window.harness.mount(options)
      await window.harness.render(id, [local])
      return id
    },
    { options: { mode: 'refract' as const, container: BOX, ...options }, local: LOCAL },
  )
  await page.evaluate(() => window.harness.nextFrames(4))
  const image = await stableScreenshot(page)
  const region = await page.evaluate((id) => {
    const filter = document.getElementById(`sessile-test-filter-${id}`)!
    return ['x', 'y', 'width', 'height'].map((a) => filter.getAttribute(a) ?? '')
  }, id)
  await page.evaluate((id) => window.harness.dispose(id), id)
  await page.evaluate(() => window.harness.nextFrames(2))
  return { image, region }
}

test('inside rim reflection paints the backdrop inside the bezel onto a container rim', async ({ page }) => {
  await openFixture(page, 'zones')
  const reference = await stableScreenshot(page)
  const noRim = await capture(page, {})
  const inside = await capture(page, {
    material: { rimReflection: RIM },
    refraction: { rimReflectionSource: 'inside' },
  })
  const outside = await capture(page, { material: { rimReflection: RIM } })

  // Without a rim reflection, the rim refracts the neutral band and carries no hue.
  expect(Math.abs(record('no rim, outer rim hue', hue(noRim.image, OUTER_RIM)))).toBeLessThan(5)
  expect(Math.abs(record('no rim, inner rim hue', hue(noRim.image, INNER_RIM)))).toBeLessThan(5)

  // Inward samples reach the blue past the neutral band across the whole rim (measured ~119 / ~62 locally).
  expect(record('inside, outer rim hue', hue(inside.image, OUTER_RIM))).toBeGreaterThan(60)
  expect(record('inside, inner rim hue', hue(inside.image, INNER_RIM))).toBeGreaterThan(30)
  // Outward samples only see the box mirrored at its edge, so the band behind the outermost
  // pixels stays nearly neutral (~6) and the page's red never shows up on either source.
  const outsideInner = record('outside, inner rim hue', hue(outside.image, INNER_RIM))
  expect(hue(inside.image, INNER_RIM) - outsideInner).toBeGreaterThan(30)
  expect(record('outside, outer rim hue', hue(outside.image, OUTER_RIM))).toBeGreaterThan(-5)
  expect(outsideInner).toBeGreaterThan(-5)

  // Inward sampling needs no filter region beyond the box; outward sampling still expands it.
  expect(inside.region).toEqual(['0%', '0%', '100%', '100%'])
  expect(Number(outside.region[0])).toBeLessThan(0)

  expect(record('inside, center', meanDiff(inside.image, reference, CENTER))).toBeLessThan(16)
  expect(
    record('inside, outside corners', meanDiffOver(inside.image, reference, OUTSIDE_CORNERS)),
  ).toBeLessThan(3)
})

test('inside rim reflection keeps painting while the container fades', async ({ page }) => {
  await openFixture(page, 'zones')
  const id = await page.evaluate(
    async ({ box, local }) => {
      const id = window.harness.mount({
        mode: 'refract',
        container: box,
        material: { rimReflection: 0.6 },
        refraction: { rimReflectionSource: 'inside' },
      })
      await window.harness.render(id, [local])
      return id
    },
    { box: BOX, local: LOCAL },
  )
  await page.evaluate(() => window.harness.nextFrames(4))
  const opaque = record('opacity 1, inner rim hue', hue(await stableScreenshot(page), INNER_RIM))

  await page.evaluate((id) => window.harness.setContainerStyle(id, 'opacity', '0.6'), id)
  const faded = record('opacity 0.6, inner rim hue', hue(await stableScreenshot(page), INNER_RIM))
  // The neutral band underneath has no hue, so the faded rim keeps about 60% of it.
  expect(faded).toBeGreaterThan(opaque * 0.4)
  expect(faded).toBeLessThan(opaque * 0.8)
})
