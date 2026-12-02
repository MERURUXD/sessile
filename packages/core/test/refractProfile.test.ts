/**
 * Unit tests for @sessile/core geometric-optics 1D bezel refraction LUTs.
 * Verifies Snell's law agreement against traceBezelRay, ior=1 identity, anti-caustic fold
 * clamping, signed lip profile inversion, custom functions, and LRU caching.
 *
 * SPDX-License-Identifier: MPL-2.0
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BEZEL_HEIGHT_PROFILES,
  CAUSTIC_FOLD_LIMIT,
  DEFAULT_REFRACTION_SAMPLES,
  computeCauchyDispersionScales,
  computeCauchyIor,
  computeRefractionProfileLut,
  getRefractionProfileKey,
  resolveRefractionProfileLut,
  sampleRefractionLut,
  traceBezelRay,
} from '../src/refractProfile.ts'

test('refractProfile: Snell law LUT matches traceBezelRay across interior bezel for built-in and custom profiles', () => {
  const bezel = 20
  const thicknessRatio = 1.1
  const ior = 1.5

  for (const name of ['squircle', 'c2-squircle', 'circle', 'parabolic', 'lip'] as const) {
    const lut = computeRefractionProfileLut({
      profile: name,
      ior,
      thicknessRatio,
      caustics: true,
    })
    assert.equal(lut.samples, DEFAULT_REFRACTION_SAMPLES)
    assert.ok(lut.maxDisplacementRatio > 0)

    for (const t of [0.2, 0.45, 0.7]) {
      const lutShiftPx = sampleRefractionLut(lut.displacementRatio, t) * bezel
      const ray = traceBezelRay(
        {
          bezel,
          thickness: bezel * thicknessRatio,
          ior,
          profile: name,
        },
        t * bezel,
      )
      assert.ok(
        Math.abs(lutShiftPx - ray.shift) < 0.05,
        `${name} at t=${t}: LUT shift ${lutShiftPx} should match ray ${ray.shift}`,
      )
    }
  }

  // Custom bezel height function must also compute valid Snell refraction and stable WeakMap keys.
  const customFn = (t: number) => Math.sin(t * Math.PI * 0.5)
  assert.equal(getRefractionProfileKey(customFn), getRefractionProfileKey(customFn))
  assert.notEqual(getRefractionProfileKey(customFn), getRefractionProfileKey((t) => t))

  const customLut = computeRefractionProfileLut({
    profile: customFn,
    ior: 1.6,
    thicknessRatio: 1.2,
    caustics: true,
  })
  const customRay = traceBezelRay(
    { bezel, thickness: bezel * 1.2, ior: 1.6, profile: customFn },
    0.5 * bezel,
  )
  assert.ok(Math.abs(sampleRefractionLut(customLut.displacementRatio, 0.5) * bezel - customRay.shift) < 0.05)
})

test('refractProfile: ior=1 produces zero displacement and lip profile inverts sign on inner slope', () => {
  const airLut = computeRefractionProfileLut({
    profile: 'squircle',
    ior: 1.0,
    thicknessRatio: 1.5,
  })
  assert.equal(airLut.maxDisplacementRatio, 0)
  for (let i = 0; i < airLut.samples; i++) {
    assert.equal(airLut.displacementRatio[i], 0)
    assert.equal(airLut.normalizedDisplacement[i], 0)
  }

  const lipLut = computeRefractionProfileLut({
    profile: 'lip',
    ior: 1.5,
    thicknessRatio: 1.35,
  })
  let maxPositive = 0
  let minNegative = 0
  for (let i = 0; i < lipLut.samples; i++) {
    const v = lipLut.displacementRatio[i]!
    if (v > maxPositive) maxPositive = v
    if (v < minNegative) minNegative = v
  }
  assert.ok(maxPositive > 0.1, `expected positive outer rim shift, got ${maxPositive}`)
  assert.ok(minNegative < -0.02, `expected negative inner magnification shift on lip, got ${minNegative}`)
  assert.ok(BEZEL_HEIGHT_PROFILES.lip(0.5) > BEZEL_HEIGHT_PROFILES.squircle(0.5))
})

test('refractProfile: anti-caustic fold clamping bounds outward slope while caustics=true preserves steep peaks', () => {
  const clamped = computeRefractionProfileLut({
    profile: 'squircle',
    ior: 1.5,
    thicknessRatio: 1.5,
    caustics: false,
  })
  const raw = computeRefractionProfileLut({
    profile: 'squircle',
    ior: 1.5,
    thicknessRatio: 1.5,
    caustics: true,
  })

  const step = 1 / (clamped.samples - 1)
  const limit = CAUSTIC_FOLD_LIMIT * step + 1e-6
  for (let i = 0; i < clamped.samples - 1; i++) {
    const diff = clamped.displacementRatio[i]! - clamped.displacementRatio[i + 1]!
    assert.ok(diff <= limit, `sample ${i} violates fold limit: diff=${diff} > ${limit}`)
  }
  // Rim boundary is held instead of dropping to 0 at z(0)=0 when caustics are off.
  assert.ok(clamped.displacementRatio[0]! >= clamped.displacementRatio[1]! - 1e-6)
  // Unclamped squircle has a steeper peak near the outer rim than the clamped curve.
  assert.ok(raw.maxDisplacementRatio > clamped.maxDisplacementRatio)
})

test('refractProfile: LRU resolver caches identical optical configs and defaults to squircle', () => {
  const defaultLut = resolveRefractionProfileLut()
  const explicitSquircle = resolveRefractionProfileLut({
    profile: 'squircle',
    ior: 1.5,
    thicknessRatio: 1.0,
    caustics: false,
  })
  assert.equal(defaultLut, explicitSquircle)
  assert.ok(defaultLut.maxDisplacementRatio > 0)

  const sqA = resolveRefractionProfileLut({ profile: 'squircle', ior: 1.5, thicknessRatio: 1.35, caustics: false })
  const sqB = resolveRefractionProfileLut({ profile: 'squircle', ior: 1.5, thicknessRatio: 1.35, caustics: false })
  const sqC = resolveRefractionProfileLut({ profile: 'squircle', ior: 1.8, thicknessRatio: 1.35, caustics: false })
  assert.equal(sqA, sqB)
  assert.notEqual(sqA, sqC)

  // Sample clamping outside [0, 1].
  assert.equal(sampleRefractionLut(sqA.displacementRatio, -0.5), sqA.displacementRatio[0])
  assert.equal(sampleRefractionLut(sqA.displacementRatio, 1.5), sqA.displacementRatio[sqA.samples - 1])
})

test('refractProfile: c2-squircle has finite rim slope and C2 curvature continuity at the plateau', () => {
  const fn = BEZEL_HEIGHT_PROFILES['c2-squircle']
  assert.equal(fn(-0.5), 0)
  assert.equal(fn(0), 0)
  assert.equal(fn(1), 1)
  assert.equal(fn(1.5), 1)
  assert.equal(fn(0.5), 1 - 0.5 ** 4)

  // Finite outer-rim slope f'(0) = 4 (no vertical tangent singularity).
  const eps = 1e-4
  const rimSlope = (fn(eps) - fn(0)) / eps
  assert.ok(Math.abs(rimSlope - 4) < 1e-2, `expected rim slope ~4, got ${rimSlope}`)

  // Vanishing first and second derivatives at the plateau t = 1 (C2 continuous with flat interior).
  const plateauSlope = (fn(1) - fn(1 - eps)) / eps
  const plateauCurv = (fn(1) - 2 * fn(1 - eps) + fn(1 - 2 * eps)) / (eps * eps)
  assert.ok(Math.abs(plateauSlope) < 1e-6, `expected plateau slope ~0, got ${plateauSlope}`)
  assert.ok(Math.abs(plateauCurv) < 1e-4, `expected plateau curvature ~0, got ${plateauCurv}`)

  // Contrast with circle and parabolic, which have non-zero curvature jumps at t = 1.
  const para = BEZEL_HEIGHT_PROFILES.parabolic
  const paraCurv = (para(1) - 2 * para(1 - eps) + para(1 - 2 * eps)) / (eps * eps)
  assert.ok(Math.abs(paraCurv + 2) < 1e-2)
})

test('refractProfile: Cauchy IOR and Snell dispersion scales obey Abbe definition and short-wavelength asymmetry', () => {
  // BK7 crown glass: n_d = 1.5168, V_d = 64.17 => n_F - n_C = (n_d - 1) / V_d.
  const bk7 = computeCauchyIor(1.5168, 64.17)
  assert.equal(bk7.g, 1.5168)
  assert.ok(bk7.r < bk7.g && bk7.g < bk7.b)
  assert.ok(Math.abs(bk7.b - bk7.r - (1.5168 - 1) / 64.17) < 1e-9)
  // Short-wavelength blue deviates ~2.32x farther from d-line green than red does.
  const asymmetry = (bk7.b - bk7.g) / (bk7.g - bk7.r)
  assert.ok(asymmetry > 2.2 && asymmetry < 2.45, `expected ~2.32x blue/red asymmetry, got ${asymmetry}`)

  // Air (ior=1) and disabled abbeNumber (<= 0) produce zero channel spread; extreme Abbe clamps r >= 1.
  assert.deepEqual(computeCauchyIor(1.0, 20), { r: 1, g: 1, b: 1 })
  assert.deepEqual(computeCauchyIor(1.5, 0), { r: 1.5, g: 1.5, b: 1.5 })
  assert.ok(computeCauchyIor(1.2, 0.2).r >= 1)

  // Snell dispersion scales derive directly from Cauchy channel indices and widen for lower Abbe numbers.
  const crown = computeCauchyDispersionScales({
    baseScale: 30,
    ior: 1.5,
    abbeNumber: 60,
  })
  const flint = computeCauchyDispersionScales({
    baseScale: 30,
    ior: 1.5,
    abbeNumber: 18,
  })
  assert.equal(crown.g, 30)
  assert.ok(crown.r < crown.g && crown.g < crown.b)
  assert.ok(crown.b - crown.g > crown.g - crown.r)
  assert.ok(flint.b - flint.r > crown.b - crown.r)

  // Zero baseScale or disabled Abbe number returns exact non-dispersive fallback.
  assert.deepEqual(computeCauchyDispersionScales({ baseScale: 0, ior: 1.5, abbeNumber: 20 }), {
    r: 0,
    g: 0,
    b: 0,
  })
  assert.deepEqual(computeCauchyDispersionScales({ baseScale: 24, ior: 1.5, abbeNumber: 0 }), {
    r: 24,
    g: 24,
    b: 24,
  })
})
