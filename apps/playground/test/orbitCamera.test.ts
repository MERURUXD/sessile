import assert from 'node:assert/strict'
import test from 'node:test'
import { ORBIT_ZOOM_MAX, ORBIT_ZOOM_MIN, OrbitCamera } from '../src/components/orbitCamera.ts'

const VIEWPORT = 800
const close = (actual: number, expected: number, message?: string) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, message ?? `${actual} != ${expected}`)

test('one finger orbits and a two-finger spread zooms in by the spread ratio', () => {
  const camera = new OrbitCamera()
  assert.ok(camera.pointerDown(1, 100, 100))
  camera.pointerMove(1, 140, 100, VIEWPORT)
  close(camera.target.yaw, -(40 / VIEWPORT) * 4.2)

  assert.ok(camera.pointerDown(2, 240, 100))
  const yawBefore = camera.target.yaw
  // Spread 100 -> 125: the camera moves in to 100/125 of its distance.
  camera.pointerMove(2, 265, 100, VIEWPORT)
  close(camera.target.zoom, 0.8)
  // Only one finger moved, so the midpoint moved half as far.
  close(camera.target.yaw, yawBefore - (12.5 / VIEWPORT) * 4.2)
})

test('lifting one finger of a pinch hands over to the other without a jump', () => {
  const camera = new OrbitCamera()
  camera.pointerDown(1, 0, 0)
  camera.pointerDown(2, 100, 0)
  camera.pointerMove(2, 150, 0, VIEWPORT)
  assert.ok(camera.pointerUp(1))
  assert.ok(camera.grabbed)
  const { yaw, zoom } = camera.target
  camera.pointerMove(2, 160, 0, VIEWPORT)
  close(camera.target.yaw, yaw - (10 / VIEWPORT) * 4.2)
  close(camera.target.zoom, zoom)
  camera.pointerUp(2)
  assert.equal(camera.grabbed, false)
})

test('a third finger is ignored and zoom stays within its limits', () => {
  const camera = new OrbitCamera()
  assert.ok(camera.pointerDown(1, 0, 0))
  assert.ok(camera.pointerDown(2, 10, 0))
  assert.equal(camera.pointerDown(3, 20, 0), false)
  assert.equal(camera.pointerMove(3, 30, 0, VIEWPORT), false)

  camera.wheel(-1e6, false)
  assert.equal(camera.target.zoom, ORBIT_ZOOM_MIN)
  camera.wheel(1e6, true)
  assert.equal(camera.target.zoom, ORBIT_ZOOM_MAX)
})

test('a trackpad pinch (Ctrl+wheel) zooms faster per pixel than a mouse wheel', () => {
  const mouse = new OrbitCamera()
  const pinch = new OrbitCamera()
  mouse.wheel(-10, false)
  pinch.wheel(-10, true)
  assert.ok(pinch.target.zoom < mouse.target.zoom)
  assert.ok(mouse.target.zoom < 1)
})

test('step advances once per frame timestamp so every pane can call it', () => {
  const camera = new OrbitCamera()
  camera.pointerDown(1, 0, 0)
  camera.pointerMove(1, 100, 0, VIEWPORT)
  camera.pointerUp(1)
  assert.ok(camera.step(1000))
  const afterFirst = camera.yaw
  // The same frame seen by a second pane changes nothing.
  assert.ok(camera.step(1000))
  assert.equal(camera.yaw, afterFirst)
  // After an idle gap the first step is one nominal frame, not a jump to the target.
  const fresh = new OrbitCamera()
  fresh.reset()
  fresh.wheel(500, false)
  fresh.step(0)
  const firstZoomStep = fresh.zoom - 1
  assert.ok(firstZoomStep > 0 && firstZoomStep < (fresh.target.zoom - 1) * 0.3)

  let now = 1000
  while (camera.step((now += 16))) {
    if (now > 10_000) assert.fail('camera never settled')
  }
  assert.ok(Math.abs(camera.yaw - camera.target.yaw) <= 5e-4, 'camera settles on its target')
})
