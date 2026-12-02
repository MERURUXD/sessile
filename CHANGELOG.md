# Changelog

All notable changes to the published `@sessile/*` packages (`@sessile/core`, `@sessile/dom`, `@sessile/presets`, `@sessile/react`) are documented in this file.

## [Unreleased]

## [0.6.1] - 2026-12-02

### Added

- **Rim Reflection Source (`@sessile/dom`)**: `RefractFilterConfig.rimReflectionSource` (`'outside' | 'inside'`, default `'outside'`, exported as `RimReflectionSource`) chooses where the Route B3 rim reflection takes its colors. It flows through `RefractFilterFrame`, the `refraction` option and `GlassSurfaceFrame.refraction` like the other lens settings; it is a sampling strategy rather than a material property, so `OpticalMaterial` does not carry it. Chromium only feeds a `backdrop-filter` the backdrop inside the filtered element's box, mirrored past its edge, so on a `backdropTarget: 'container'` surface (and on a morph layer that samples exactly its shape box since 0.5.2) an outward sample never reaches the page around the glass: it only colors the outermost rim pixels with the box's own interior. `'inside'` displaces the same blurred, saturated, rim-masked branch inward along the bezel normal instead, so the reflection covers the whole rim band, keeps working while the host fades its own opacity, and leaves the filter region at `0%..100%` (no `userSpaceOnUse` expansion). The inward scale is capped at the shape's thinner side, so no sample crosses the midline of a small control (a 40px icon button reaches at most 20px in). One scale serves the whole field, so separate primitives are limited by the thinnest; an absorbed droplet yields to the dominant primitive, so a morph's last frame reflects exactly like the resting surface. Legibility routing is unchanged. A real-Chromium spec on a red / neutral / blue backdrop pins that `'inside'` carries the inner color across the rim of a container surface, including at 60% host opacity, while neither source picks up the surroundings. The hand-off spec now covers both sources at device scales 1, 1.25 and 1.5.

## [0.6.0] - 2026-12-02

### Added

- **Followed Legibility Frames (`@sessile/dom`)**: `GlassSurfaceFrame.legibility` applies a legibility response another surface already resolved, usually `getLegibilityParams()` of the resting surface a morph layer hands off to. That frame's Route B3 filter table, veil film (`veilRgba`), fallback correction stage, blur boost, saturation and refraction scale, and edge compensation all come from those params, so the last morph frame paints what the resting surface does instead of a second, separately smoothed response. The controller's own driver is not sampled, resolved or ticked while such frames render; `null` turns legibility off for the frame and `undefined` keeps the driver from `setLegibility`. The veil paints `veilRgba` as is: a literal-color `frostedBackground` / `refractTintBackground` is ignored because the source already composited its film onto its own base tint, while an override the film cannot be composited onto stays verbatim. Solid mode ignores the field. `getLegibilityParams()` returns the followed params while the last frame carries them. A real-Chromium spec pins the hand-off with legibility at device scales 1, 1.25 and 1.5.

## [0.5.2] - 2026-12-02

### Added

- **Glass Shape Bounds and Absorbed Primitives (`@sessile/core`)**: Added `computeFieldShapeBounds`, a tight box around a field's zero isosurface that extends past the primitives' union only by the `smin` bulge that can actually reach a side (`(k - gap)^2 / 4k` for two primitives, none once their boxes are `blendK` apart), and `findShapeDominantPrimitive`, which recognizes a primitive absorbed so deep inside another that `smin` never blends within the shape or a given edge band. An absorbed primitive now yields the outer rect's analytic contour.

### Fixed

- **Morph-to-Rest Edge Pop (`@sessile/dom`)**: The last frame of a morph and the resting `backdropTarget: 'container'` surface now sample and encode identical pixels. Chromium only supplies backdrop pixels inside the sampling element's own box, so rim reflection, dispersion and edge antialiasing depend on where that box ends; the Route B3 layer used to pad the shape by `blendK + 6` px (34 px on a popover's last opening frame, whose droplet is still merged inside the panel) and round to whole pixels, while the resting container samples exactly its border box. `computeClampedRefractBounds` now returns the unrounded shape box, a single-rect field (including an absorbed droplet) renders its refract layer on exactly that box, and the filter encodes an absorbed droplet with the same nine-slice lens as the panel alone. Fields of separate shapes still snap to the device and texel grid so stationary droplets do not shimmer while another is dragged. A real-Chromium spec pins both at device scales 1, 1.25 and 1.5.

## [0.5.1] - 2026-12-02

### Fixed

- **Outward Rim Reflection Inner Seam (`@sessile/dom`)**: Expanded the Route B3 SVG `<filter>` region in `userSpaceOnUse` while `rimReflection > 0` (by `ceil(outwardReach * 0.5) + 20` px on each side, restoring `0%..100%` when disabled). Previously, the fixed `0%..100%` filter region clipped `rimBlur`/`rimVivid` at the element's border box on `backdropTarget: 'container'` surfaces, causing outward `feDisplacementMap` sampling to return transparent pixels near the outer rim and step abruptly into an opaque rectangular inner border.

## [0.5.0] - 2026-12-02

### Added

- **Live-DOM Surrounding Rim Reflection (`@sessile/core`, `@sessile/dom`)**: Encoded the analytical beveled rim mask (`[128, 255]`) in the unused blue channel of Stored-PNG displacement maps and added optional `rimReflection` (`[0, 1]`) support to `OpticalMaterial`, `RefractFilterConfig`, and `GlassSurfaceController`. When positive, Chromium's Route B3 SVG filter samples the surrounding live DOM outward along the bezel normal (negative displacement scale + soft blur + saturation boost) and blends it onto the beveled rim without DOM snapshots; while legibility is active, the branch routes through `legible` with identity saturation so contrast bounds stay intact.
- **Enhanced Physical Rim Lighting (`@sessile/core`)**: Split WebGL2 `rimMode: 'physical'` lighting into independent opposite-side internal back-bounce (`rimBackBounce`), warm bottom/opposite caustic concentration (`rimCaustic`), crisp 1.2px diagonal edge catchlight (`bezelShine`), and optional ambient colored rim bounce (`rimBounceRgba`), all scaled by `rimOpacity` with matching `interpolateOpticalMaterial` and `compensateLegibilityEdges` support.
- **Physical Cauchy / Abbe Dispersion (`@sessile/core`, `@sessile/dom`)**: Added optional `abbeNumber` (`V_d`) support to `OpticalMaterial`, `RefractFilterConfig`, and `GlassSurfaceController`, backed by `computeCauchyIor` and `computeCauchyDispersionScales` in `@sessile/core/internal` using Fraunhofer C/d/F wavelengths. When `abbeNumber > 0`, RGB channel displacement scales are derived directly from paraxial Snell's law and the 2-term Cauchy relation and compose additively with pixel `dispersion` for continuous material interpolation.
- **`c2-squircle` Bezel Cross-Section (`@sessile/core`)**: Added the `'c2-squircle'` (`1 - (1 - t)^4`) profile to `RefractionProfileName`, `BEZEL_HEIGHT_PROFILES`, and the WebGL2 `physical` rim shader (`evalBezelHeight`), providing a finite outer-rim slope and C² curvature-continuous merge into the flat glass interior.

## [0.4.0] - 2026-11-29

### Breaking

- **Narrowed Entry Points (all packages)**: Each package's main entry now holds only its stable API. Optional modules, the experimental components and helpers that only sibling packages need moved to subpath exports; nothing was removed, and behavior is unchanged. A test now pins the runtime export list of every entry point.

| Entry | Holds |
| --- | --- |
| `@sessile/core` | Contracts and defaults, N-primitive SDF field, contour extraction, spring and timeline physics, CSS optics parsing and interpolation |
| `@sessile/core/overlay` | `createGlassOverlayRenderer` (WebGL2 / 2D edge renderer) |
| `@sessile/core/legibility` | Legibility solver, backdrop telemetry and the sRGB luminance helpers (`linearToSrgb`, `srgbToLinear`, `srgbLuma`, `relativeLuminance`, `contrastRatio`) |
| `@sessile/core/internal` | Displacement-map builder, refraction LUTs and tile cache, shader sources, bevel and color-matrix builders. No semver guarantee |
| `@sessile/dom` | `GlassSurfaceController`, capability and frame helpers, CSS surface readers, and the morph-layer building blocks (`createRefractFilterController`, `buildBackdropFilterCss`, `computeClampedRefractBounds`, `formatRgbaCss`) |
| `@sessile/dom/legibility` | `createGlassLegibility`, `createRegionProbe`, `measureImageTelemetry` |
| `@sessile/dom/internal` | `resetCapabilityCache`, bezel and map-scale helpers, `computeAutoSurfaceBounds`, backdrop CSS parsers. No semver guarantee |
| `@sessile/react` | `useElasticPress`, `useReducedMotion` |
| `@sessile/react/experimental` | `GlassField`, `GlassPrimitive`, `useGlassField`, `useOptionalGlassField`, `useGlassMorph` |
| `@sessile/presets` | Morphing popover |
| `@sessile/presets/experimental` | Segmented pill, drag-merge |

Migration: change the import path of each moved name. The type checker names every one. For example:

```diff
-import { createGlassOverlayRenderer, compensateLegibilityEdges, type LegibilityParams } from '@sessile/core'
+import { createGlassOverlayRenderer } from '@sessile/core/overlay'
+import { compensateLegibilityEdges, type LegibilityParams } from '@sessile/core/legibility'
-import { createRegionProbe } from '@sessile/dom'
+import { createRegionProbe } from '@sessile/dom/legibility'
```

Types that appear in the controller and overlay contracts (`IGlassOverlayRenderer`, `RendererCapabilities`, `GlassLegibilityOptions`, `BackdropProbe`, `RefractionProfileName`, `BezelHeightProfileName`) stay importable from the main entries.

- **Injected Legibility (`@sessile/dom`)**: `GlassSurfaceController` no longer builds the legibility state from plain options. Create it with `createGlassLegibility` from `@sessile/dom/legibility` and pass the result to the `legibility` option or `setLegibility`, one per surface. The controller now imports the solver as a type only, so a bundle that renders glass without legibility drops it: `GlassSurfaceController` alone went from 96.9 KB to 89.5 KB minified (32.8 KB to 30.0 KB gzip).

```diff
+import { createGlassLegibility } from '@sessile/dom/legibility'
-controller.setLegibility({ foreground, tier, probe })
+controller.setLegibility(createGlassLegibility({ foreground, tier, probe }))
```

### Changed

- **`sideEffects: false` (all packages)**: No module runs code on import, so bundlers may drop any export a host never uses.

## [0.3.2] - 2026-11-26

### Performance

- **Shared Legibility Cadence (`@sessile/dom`)**: Smoothed risk moves past the deadband now commit on the first frame of a shared 100ms slot, derived from the animation-frame timestamp, so every surface on the page rewrites its filter, veil and edge in the same frame. Surfaces that crossed the deadband in different frames used to keep Chromium repainting a backdrop filter on almost every frame of a scroll; on a library page with ~11 refracting surfaces this cut tint-on scroll GPU time by about a third. Settling and the first real sample still commit at once.
- **Shared Region Boxes (`@sessile/dom`)**: `createRegionProbe` reads each region's bounding box once per task and drops the boxes on every notification, so G surfaces sampling R regions in one scroll event read R rects instead of G x R.

## [0.3.1] - 2026-11-26

### Added

- **Container Backdrop (`@sessile/dom`)**: `GlassSurfaceControllerOptions.backdropTarget: 'container'` paints the backdrop sample and veil tint (legibility film and correction included) on the container itself and creates only the overlay canvas. It is meant for a single resting surface clipped by its own border radius: the host's opacity, filter or mask animations keep sampling the page, where a child backdrop layer would treat the animating host as its Backdrop Root. Refraction bounds default to the container's border box, and `clear` / `dispose` restore the container's own inline styles.
- **Shared Overlay Context (`@sessile/core`)**: `createGlassOverlayRenderer({ context: 'shared' })` draws every shared overlay with one page-wide WebGL2 context on an `OffscreenCanvas`. The surface only grows, each frame is drawn at its bottom-left corner and copied into the host's 2D canvas inside the same `render()` call, so hosts of different sizes never reallocate the drawing buffer. Pages with dozens of surfaces stay under the browser's live WebGL context cap (Chromium evicts the oldest past about 16) while resting and morphing surfaces keep the same shader. The context is created on first mount and released with the last host; without `OffscreenCanvas` or WebGL2, and while the context is lost, hosts draw with 2D Canvas. `context: '2d'` skips WebGL2 entirely.
- **Shared Edge Compensation (`@sessile/core`)**: `compensateLegibilityEdges(material, params, out)` applies the legibility response to a material's edge alphas (hairline and rim by `hairlineScale`, shadow by `shadowScale`) into a caller buffer. Hosts that draw their own morph overlay use it so the hand-off to a resting surface keeps the same edge.

### Performance

- **Legibility Before Displacement (`@sessile/dom`)**: The Route B3 legibility stage now compresses `bgOptics` before the displacement inputs instead of re-reading `refractSmooth`. Chromium evaluates a filter result once per reference, so the old stage ran the whole displacement chain three times per frame.
- **Risk Deadband (`@sessile/dom`)**: The smoothed risk re-resolves the response only after it moves by `0.02` or settles, so a backdrop scrolling under the glass no longer rewrites the filter and redraws the edge every frame. Settling always commits the exact target.

### Fixed

- **Subpixel-Stable Edge Lines (`@sessile/core`)**: The WebGL2 overlay's outer hairline, uniform inner border and glass edge now use box-filtered pixel coverage. Lines thinner than a pixel used to keep a smoothstep around their centre, so their total alpha swung by up to 1.7x as the shape moved by a fraction of a pixel: thin edges shimmered while morphing and jumped where a morph handed off to a resting surface at a different subpixel offset.
- **Popover Opening Lands on Open (`@sessile/presets`)**: The opening springs were still ringing at `openDurationSec`, so the last opening frame sat about 1.3px of corner radius (on a 360px panel) and a fraction of morph, dip and blur short of the resting `open` state, and the hand-off to a resting surface stepped. Their residuals now fade out from `POPOVER_MORPH_DEFAULTS.openLandingStart` (normalized `0.7`), so `evaluatePopoverMotion('opening', 1)` equals the `open` state and the geometry matches exactly.

## [0.3.0] - 2026-11-25

### Added

- **Adaptive Backdrop Legibility (`@sessile/core`, `@sessile/dom`)**: The host fixes the foreground (text color, optional polarity, tier `clear` / `regular` / `legible` or an explicit WCAG contrast) and the glass yields. `@sessile/core` adds the goal solver (`resolveLegibilityGoal`), risk mapping (`computeBackdropRisk`), the allocation-free material response (`resolveLegibilityParams`, `createLegibilityParams`), an area-weighted telemetry accumulator and grid measurement (`createTelemetryAccumulator`, `measureTelemetryGrid`; telemetry carries luminance and channel-extreme tails so host `brightness` / `contrast` are bounded on colored backdrops, with the dark tail in `srgbLuma`), an attack/hold/release smoother (`createAsymmetricSmoother`), and `tryParseCssRgba` (returns `null` for colors it cannot resolve). `@sessile/dom` adds `GlassSurfaceControllerOptions.legibility`, `setLegibility`, `setBackdropTelemetry` and `getLegibilityParams`, the `BackdropProbe` plugin contract, `createRegionProbe` and the CORS-respecting `measureImageTelemetry`. On Chromium a luminance / table / arithmetic stage (composed on an alpha-flattened copy, then re-masked) between `refractSmooth` and the self-mask compresses the backdrop per pixel, always meeting the ceiling while risk moves only the knee. Safari and Firefox get a film plus a separate `brightness` / `contrast` correction stage after the host's veil optics (`LegibilityParams.fallbackVeil`, `BuildBackdropFilterCssParams.correction`). Edge Optics compensation scales alphas only. Updates never re-encode the Stored-PNG map or resize layers.
- **Color & Contrast Helpers (`@sessile/core`)**: Exported `srgbToLinear`, `linearToSrgb`, `relativeLuminance`, `srgbLuma` and `contrastRatio`, plus the `LEGIBILITY_*` policy, smoothing and stage constants and `TELEMETRY_STRIDE` (6 floats per grid cell: `lumaHigh, lumaLow, channelHigh, channelLow, chroma, detail`).
- **Backdrop Filter Correction Stage (`@sessile/dom`)**: `buildBackdropFilterCss` accepts an optional `correction` brightness/contrast pair, emitted after `veil` as its own filter functions because CSS clamps between them.

### Fixed

- **Nine-Slice Joint Seams (`@sessile/dom`)**: Circles and capsules no longer show a cross or mid-line seam on the Route B3 refraction map. Corner tiles and edge strips used to abut where `span` or `rise` collapsed to `0`, and once the filter was rasterized at a non-integer device offset (fractional DPR, subpixel `transform`), the antialiased joint dropped map alpha and leaked unrefracted backdrop. All 9 pieces are now always emitted with a `2 * pad` overlap underlay, so subpixel-positioned capsules also stay on the nine-slice path instead of falling back to the full map.

## [0.2.0] - 2026-11-24

### Breaking Changes

- **Snell's Law Geometric Optics Refraction (`@sessile/core`, `@sessile/dom`)**: Replaced the legacy empirical power-law refraction curves (`power`, `falloff` on `RefractMapParams` and `RefractFilterConfig`) with a physical 1D Snell's Law bezel lookup table (`profile`, `ior`, `thicknessRatio` / `strength`, `caustics`) and `NORMAL_FLOOR = 0.25` saddle softening to eliminate 180° gradient flips across `smin` necks.
- **Calibrated SVG Displacement Scale (`@sessile/dom`)**: Calibrated `feDisplacementMap` scale to `2 * maxDisplacementPx * scaleMultiplier` derived directly from the resolved Snell profile and suppressed chromatic dispersion to `0` when base displacement is zero.

### Added

- **Snell Profile LUT & Optional 3D Rim Optics (`@sessile/core`)**: Added `computeRefractionProfileLut`, `resolveRefractionProfileLut`, `sampleRefractionLut`, `traceBezelRay`, `BEZEL_HEIGHT_PROFILES` (`'squircle'`, `'circle'`, `'parabolic'`, `'lip'`), `CAUSTIC_FOLD_LIMIT`, and `NORMAL_FLOOR`. Added optional `'physical'` 3D slope lighting to `RimMode` while keeping `'directional'` and `'soft'` as the defaults.
- **Nine-Slice Fast Path (`@sessile/core`, `@sessile/dom`, #13)**: Added a shared 64-entry LRU tile generator (`resolveRefractTiles`, `clearRefractTilesCache`, `MAX_REFRACT_TILE_PX`) and an adaptive Route B3 self-masked `<feFlood>` + `<feImage>` + `<feMerge result="map">` SVG filter stage (`RefractFilterConfig.nineSlice`, default `true`). Single-primitive surfaces keep 1:1 edges, support `cornerBend` (`radius < bezel`), and resize with zero PNG re-encoding or `href` writes, falling back automatically for `N=0`, `N >= 2` liquid bridges, tiny elements, and subpixel-positioned capsules.
- **Full-Map Pixel Budget & CLI Benchmark Suite (`@sessile/dom`, `pnpm bench`, #14)**: Added `DEFAULT_MAX_REFRACT_MAP_PIXELS = 96_000`, `resolveEffectiveMapScale`, and `RefractFilterConfig.maxMapPixels` (`0` disables capping) to bound full-field Stored-PNG encoding area to final rounded PNG dimensions without degrading compact `<= 128px` 1:1 controls. Added a zero-dependency Node CLI benchmark suite (`pnpm bench`, supporting `--quick`, `--json`, and `--filter`).
- **Area-Preserving 2D Motion Model (`@sessile/core`, `@sessile/presets`, #15)**: Added `computeAreaPreservingScale`, `deformSizePreservingArea`, and `AreaPreservingScale` (`scaleX = s^cos(2*theta)`, `scaleY = 1 / scaleX`). Integrated directional rubber-band stretch (`ElasticPressOptions.dragStretchRatio`, default `0.12`), area-conserving `SegmentedPillOptions.preserveArea` (default `true`), and bounds-clamped velocity squash-and-stretch with aligned mid-flight `hitTest()` in `DragMergeOptions` (`velocityStretch`, default `0.08`, and `velocityStretchReferencePxPerSec`, default `900`).
- **Capability Detection Hardening (`@sessile/dom`)**: Hardened `supportsSvgBackdropRefraction` against iPadOS desktop-mode (`Macintosh` + `maxTouchPoints > 1`) user agents and Chromium `userAgentDataBrands`.

### Migration Guide (`0.1.0` -> `0.2.0`)

1. **Update refraction configuration keys**:

   | `0.1.0` option | `0.2.0` replacement | Notes |
   | --- | --- | --- |
   | `power` | `profile` | `'squircle'` (default), `'circle'`, `'parabolic'`, `'lip'`, or custom `BezelHeightFn` |
   | `falloff` | `ior` + `caustics` | Index of refraction `ior` defaults to `1.5`; `caustics` defaults to `false` |
   | `strength` / displacement gain | `strength` (`RefractFilterConfig`) / `thicknessRatio` (`RefractMapParams`) | Dimensionless glass plateau thickness divided by bezel width |

2. **Optional opt-out flags for new default behaviors**:
   - Disable 9-slice SVG map composition: `nineSlice: false`
   - Disable full-map encoded pixel area capping: `maxMapPixels: 0`
   - Disable directional press/drag squash-and-stretch: `dragStretchRatio: 0` (`useElasticPress` / `createElasticPressController`)
   - Keep legacy linear squeeze ratios on segmented pills: `preserveArea: false`
   - Disable spring velocity stretch on drag-merge nodes: `velocityStretch: 0`

## [0.1.0]

Initial public release of `@sessile/core`, `@sessile/dom`, `@sessile/presets`, and `@sessile/react` under the `@sessile/*` package scope.
