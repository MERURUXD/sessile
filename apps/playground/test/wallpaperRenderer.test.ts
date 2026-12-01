import assert from 'node:assert/strict'
import test from 'node:test'
import { createWallpaperRenderer } from '../src/components/wallpaperRenderer.ts'

test('blackhole gestures start only on active wallpaper canvases and restore touch action', (t) => {
  const windowTarget = new EventTarget()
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

  const makeCanvas = () =>
    Object.assign(new EventTarget(), {
      style: { touchAction: 'pan-y' },
      getContext: () => ({ createVertexArray: () => null, deleteVertexArray: () => {} }),
    }) as unknown as HTMLCanvasElement

  const canvas = makeCanvas()
  const other = makeCanvas()
  const renderer = createWallpaperRenderer(canvas)!
  const second = createWallpaperRenderer(other)!
  try {
    const pointer = (type: string, target: EventTarget) => {
      const event = new Event(type)
      Object.defineProperties(event, {
        target: { value: target },
        button: { value: 0 },
        pointerId: { value: 1 },
        clientX: { value: 10 },
        clientY: { value: 10 },
      })
      windowTarget.dispatchEvent(event)
    }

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
