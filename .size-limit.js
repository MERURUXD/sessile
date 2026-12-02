// Bundle-size budgets for every public entry point, checked in CI by `pnpm size`.
//
// Sizes are what an application pays after bundling: minified, brotli-compressed, with the
// sibling @sessile/* packages bundled in and React left to the host. Entries point at `src/`:
// with `erasableSyntaxOnly` the build only strips types, so the bundle matches `dist/` and the
// check does not need a build first. `internal` subpaths serve the sibling packages only and are
// already counted inside them, so they get no budget of their own.
//
// The `import` entries guard tree-shaking: pulling one function from a main entry must not drag
// in optional modules such as the legibility solver. Limits sit about 5% above the measured
// size; raise one only together with the change that needs it.

/** @param {string} name @param {string} path @param {string} limit @param {string} [imports] */
const entry = (name, path, limit, imports) => ({
  name,
  path,
  limit,
  ...(imports === undefined ? {} : { import: imports }),
  ignore: ['react', 'react-dom'],
})

export default [
  entry('@sessile/core', 'packages/core/src/index.ts', '9.5 kB'),
  entry('@sessile/core { computeSmin }', 'packages/core/src/index.ts', '450 B', '{ computeSmin }'),
  entry('@sessile/core/overlay', 'packages/core/src/entries/overlay.ts', '10.3 kB'),
  entry('@sessile/core/legibility', 'packages/core/src/entries/legibility.ts', '3.2 kB'),
  entry('@sessile/dom', 'packages/dom/src/index.ts', '29.8 kB'),
  entry(
    '@sessile/dom { createGlassSurfaceController }',
    'packages/dom/src/index.ts',
    '27.4 kB',
    '{ createGlassSurfaceController }',
  ),
  entry('@sessile/dom/legibility', 'packages/dom/src/entries/legibility.ts', '4.2 kB'),
  entry('@sessile/react', 'packages/react/src/index.ts', '3.2 kB'),
  entry('@sessile/react/experimental', 'packages/react/src/entries/experimental.ts', '30.8 kB'),
  entry('@sessile/presets', 'packages/presets/src/index.ts', '6.1 kB'),
  entry('@sessile/presets/experimental', 'packages/presets/src/entries/experimental.ts', '5.1 kB'),
]
