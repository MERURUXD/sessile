export const ORBIT_ZOOM_MIN = 0.55
export const ORBIT_ZOOM_MAX = 1.85
const PITCH_MIN = -1.45
const PITCH_MAX = 1.15
/** Radians of orbit per viewport-size of drag. */
const YAW_PER_VIEWPORT = 4.2
const PITCH_PER_VIEWPORT = 3.0
/** Mouse wheels report large steps; trackpad pinches arrive as small Ctrl+wheel deltas. */
const WHEEL_ZOOM_RATE = 0.0012
const PINCH_WHEEL_ZOOM_RATE = 0.01
const EASE_RATE = 14
/** A longer gap means the loop slept; easing then resumes from one nominal frame, not a jump. */
const MAX_FRAME_GAP_MS = 100
const NOMINAL_FRAME_S = 1 / 60
const SETTLE_EPSILON = 5e-4

interface TrackedPointer {
  x: number
  y: number
}

/**
 * Eased orbit camera driven by mouse drag, wheel and one- or two-finger touch. One instance is
 * shared by every canvas showing the scene, so split panes always agree and a pane opened later
 * starts from the current view instead of the default one.
 */
export class OrbitCamera {
  yaw = 0
  pitch = 0
  zoom = 1
  private targetYaw = 0
  private targetPitch = 0
  private targetZoom = 1
  private readonly pointers = new Map<number, TrackedPointer>()
  private steppedMs = Number.NaN
  private moving = false

  /** True while any pointer holds the camera. */
  get grabbed(): boolean {
    return this.pointers.size > 0
  }

  /** Two pointers at most: a third finger would make the pinch distance ambiguous. */
  pointerDown(id: number, x: number, y: number): boolean {
    if (this.pointers.size >= 2 || this.pointers.has(id)) return false
    this.pointers.set(id, { x, y })
    return true
  }

  /**
   * One pointer orbits. Two pointers orbit by their midpoint and zoom by their spread, applied
   * incrementally so lifting either finger hands over to the other without a jump.
   */
  pointerMove(id: number, x: number, y: number, viewport: number): boolean {
    const moved = this.pointers.get(id)
    if (!moved) return false
    let other: TrackedPointer | undefined
    for (const [key, pointer] of this.pointers) {
      if (key !== id) other = pointer
    }
    if (!other) {
      this.orbit(x - moved.x, y - moved.y, viewport)
    } else {
      const spreadBefore = Math.hypot(moved.x - other.x, moved.y - other.y)
      const spreadAfter = Math.hypot(x - other.x, y - other.y)
      // The midpoint moves by half of the one finger's motion.
      this.orbit((x - moved.x) / 2, (y - moved.y) / 2, viewport)
      if (spreadBefore > 0 && spreadAfter > 0) this.scaleZoom(spreadBefore / spreadAfter)
    }
    moved.x = x
    moved.y = y
    return true
  }

  pointerUp(id: number): boolean {
    return this.pointers.delete(id)
  }

  /** Drops every pointer, for when the last canvas that could own the gesture goes away. */
  release(): void {
    this.pointers.clear()
  }

  /** deltaPx is the wheel's vertical delta in pixels; pinch marks a trackpad pinch (Ctrl+wheel). */
  wheel(deltaPx: number, pinch: boolean): void {
    this.scaleZoom(Math.exp(deltaPx * (pinch ? PINCH_WHEEL_ZOOM_RATE : WHEEL_ZOOM_RATE)))
  }

  reset(): void {
    this.targetYaw = 0
    this.targetPitch = 0
    this.targetZoom = 1
  }

  /**
   * Eases toward the target and returns whether the camera still moves. Every canvas calls it
   * from its own animation frame; frames share a timestamp, so repeat calls in one frame are
   * no-ops and the shared state advances once.
   */
  step(nowMs: number): boolean {
    if (nowMs === this.steppedMs) return this.moving
    const gapMs = nowMs - this.steppedMs
    const dt = gapMs > 0 && gapMs <= MAX_FRAME_GAP_MS ? gapMs / 1000 : NOMINAL_FRAME_S
    this.steppedMs = nowMs
    const damp = 1 - Math.exp(-Math.max(dt, NOMINAL_FRAME_S) * EASE_RATE)
    this.yaw += (this.targetYaw - this.yaw) * damp
    this.pitch += (this.targetPitch - this.pitch) * damp
    this.zoom += (this.targetZoom - this.zoom) * damp
    this.moving =
      this.grabbed ||
      Math.abs(this.targetYaw - this.yaw) > SETTLE_EPSILON ||
      Math.abs(this.targetPitch - this.pitch) > SETTLE_EPSILON ||
      Math.abs(this.targetZoom - this.zoom) > SETTLE_EPSILON
    return this.moving
  }

  private orbit(dx: number, dy: number, viewport: number): void {
    this.targetYaw -= (dx / viewport) * YAW_PER_VIEWPORT
    this.targetPitch = clamp(
      this.targetPitch + (dy / viewport) * PITCH_PER_VIEWPORT,
      PITCH_MIN,
      PITCH_MAX,
    )
  }

  private scaleZoom(factor: number): void {
    this.targetZoom = clamp(this.targetZoom * factor, ORBIT_ZOOM_MIN, ORBIT_ZOOM_MAX)
  }

  /** Read-only view of the eased-toward target, for tests and debugging. */
  get target(): { yaw: number; pitch: number; zoom: number } {
    return { yaw: this.targetYaw, pitch: this.targetPitch, zoom: this.targetZoom }
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
