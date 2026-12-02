import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from 'react'
import type { ThemeMode } from '@sessile/core'
import { GlassSurfaceController, type RimReflectionSource } from '@sessile/dom'
import type { GlobalGlassMaterial } from '../labDefaults.ts'

interface ChipSpec {
  id: string
  width: number
  height: number
  radius: number
}

/** A card, a button and a 40px icon button: the inward reach cap matters most on the smallest. */
const CHIPS: readonly ChipSpec[] = [
  { id: 'card', width: 196, height: 64, radius: 22 },
  { id: 'button', width: 56, height: 56, radius: 28 },
  { id: 'icon', width: 40, height: 40, radius: 20 },
]

export interface StaticRimChipsProps {
  theme: ThemeMode
  glass: GlobalGlassMaterial
  source: RimReflectionSource
  ink: string
  caption: string
}

/**
 * Resting glass on `backdropTarget: 'container'`, the way a host paints static controls: the
 * element carries its own backdrop filter, so Chromium only feeds it the backdrop inside its box.
 */
export function StaticRimChips({ theme, glass, source, ink, caption }: StaticRimChipsProps): ReactElement {
  const chipRefs = useRef<(HTMLDivElement | null)[]>([])
  const [controllers, setControllers] = useState<GlassSurfaceController[]>([])

  useEffect(() => {
    const created = chipRefs.current.flatMap((el) =>
      el ? [new GlassSurfaceController({ container: el, backdropTarget: 'container' })] : [],
    )
    setControllers(created)
    return () => {
      for (const controller of created) controller.dispose()
    }
  }, [])

  useLayoutEffect(() => {
    controllers.forEach((controller, i) => {
      const chip = CHIPS[i]!
      controller.setMode(glass.renderMode)
      controller.render({
        field: {
          blendK: 0,
          styleMix: glass.styleMix,
          primitives: [
            {
              center: { x: chip.width / 2, y: chip.height / 2 },
              size: { width: chip.width, height: chip.height },
              radius: chip.radius,
            },
          ],
        },
        material: glass.material,
        refraction: { ...glass.refraction, rimReflectionSource: source },
        theme,
      })
    })
  }, [controllers, glass, source, theme])

  return (
    <div className="pg-rim-chips" data-testid="static-rim-chips" data-rim-source={source}>
      {CHIPS.map((chip, i) => (
        <div
          key={chip.id}
          ref={(el) => {
            chipRefs.current[i] = el
          }}
          className="pg-rim-chip"
          data-chip={chip.id}
          style={{ width: chip.width, height: chip.height, borderRadius: chip.radius, color: ink }}
        >
          {chip.id === 'card' ? caption : null}
        </div>
      ))}
    </div>
  )
}
