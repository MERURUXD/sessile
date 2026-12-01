import assert from 'node:assert/strict'
import test from 'node:test'
import { blackholeCamera, createWallpaperRenderer } from '../src/components/wallpaperRenderer.ts'

function installGlobals(t: { after: (fn: () => void) => void }) {
  const windowTarget = Object.assign(new EventTarget(), { innerWidth: 800, innerHeight: 600 })
  const body = { style: { cursor: '' } }
  const globals = {
    window: windowTarget,
    document: { body },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
  }
  for (const [key, value] of Object.entries(globals)) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    })
  }
  return { windowTarget, body }
}

const makeCanvas = () =>
  Object.assign(new EventTarget(), {
    style: { touchAction: 'pan-y' },
    getContext: () => ({ createVertexArray: () => null, deleteVertexArray: () => {} }),
  }) as unknown as HTMLCanvasElement

function dispatchPointer(
  windowTarget: EventTarget,
  type: string,
  target: EventTarget,
  pointerId = 1,
  clientX = 10,
  clientY = 10,
) {
  const event = new Event(type)
  Object.defineProperties(event, {
    target: { value: target },
    button: { value: 0 },
    pointerId: { value: pointerId },
    clientX: { value: clientX },
    clientY: { value: clientY },
  })
  windowTarget.dispatchEvent(event)
}

test('blackhole gestures start only on active wallpaper canvases and restore touch action', (t) => {
  const { windowTarget, body } = installGlobals(t)

  const canvas = makeCanvas()
  const other = makeCanvas()
  const renderer = createWallpaperRenderer(canvas)!
  const second = createWallpaperRenderer(other)!
  try {
    const pointer = (type: string, target: EventTarget) => dispatchPointer(windowTarget, type, target)

    renderer.setScene('blackhole')
    assert.equal(canvas.style.touchAction, 'none')
    assert.equal(other.style.touchAction, 'pan-y')

    // An unrelated lab's draggable element must not move the camera.
    pointer('pointerdown', new EventTarget())
    assert.equal(body.style.cursor, '')
    pointer('pointerdown', other)
    assert.equal(body.style.cursor, '')

    pointer('pointerdown', canvas)
    assert.equal(body.style.cursor, 'grabbing')
    pointer('pointercancel', canvas)
    assert.equal(body.style.cursor, '')

    // Both split-pane canvases can start a shared gesture.
    second.setScene('blackhole')
    pointer('pointerdown', other)
    assert.equal(body.style.cursor, 'grabbing')
    pointer('pointerup', other)
    assert.equal(body.style.cursor, '')

    renderer.setScene('chladni')
    assert.equal(canvas.style.touchAction, 'pan-y')
    pointer('pointerdown', canvas)
    assert.equal(body.style.cursor, '')
  } finally {
    renderer.dispose()
    second.dispose()
  }
  assert.equal(other.style.touchAction, 'pan-y')
})

test('split panes drive one shared camera, and wheel zoom never reaches the page', (t) => {
  const { windowTarget } = installGlobals(t)
  const left = makeCanvas()
  const right = makeCanvas()
  const first = createWallpaperRenderer(left)!
  const second = createWallpaperRenderer(right)!
  try {
    first.setScene('blackhole')
    second.setScene('blackhole')
    blackholeCamera.reset()
    const before = blackholeCamera.target

    // Two panes are open, yet one drag must move the camera once, not once per pane.
    dispatchPointer(windowTarget, 'pointerdown', left, 7, 100, 100)
    dispatchPointer(windowTarget, 'pointermove', left, 7, 140, 100)
    dispatchPointer(windowTarget, 'pointerup', left, 7, 140, 100)
    const expectedYaw = before.yaw - (40 / 600) * 4.2
    assert.ok(Math.abs(blackholeCamera.target.yaw - expectedYaw) < 1e-9)

    // A pinch whose fingers land on different panes still zooms the one camera.
    dispatchPointer(windowTarget, 'pointerdown', left, 1, 100, 100)
    dispatchPointer(windowTarget, 'pointerdown', right, 2, 200, 100)
    dispatchPointer(windowTarget, 'pointermove', right, 2, 225, 100)
    dispatchPointer(windowTarget, 'pointerup', left, 1)
    dispatchPointer(windowTarget, 'pointerup', right, 2)
    assert.ok(Math.abs(blackholeCamera.target.zoom - 0.8) < 1e-9)

    const wheel = (target: EventTarget, ctrlKey: boolean) => {
      const event = new Event('wheel', { cancelable: true })
      Object.defineProperties(event, {
        deltaY: { value: -20 },
        deltaMode: { value: 0 },
        ctrlKey: { value: ctrlKey },
      })
      target.dispatchEvent(event)
      return event
    }
    // Ctrl+wheel (and a trackpad pinch) would otherwise zoom the whole page as well.
    assert.equal(wheel(right, true).defaultPrevented, true)
    assert.ok(blackholeCamera.target.zoom < 0.8)

    // Once the pane leaves the blackhole scene the page gets its wheel back.
    second.setScene('chladni')
    assert.equal(wheel(right, true).defaultPrevented, false)
  } finally {
    first.dispose()
    second.dispose()
    blackholeCamera.reset()
  }
})
