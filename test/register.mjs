// Lets tests import src/*.ts files that import each other without extensions (the Worker bundler resolves
// those; plain Node does not). Loaded by `npm test` with --import.
import { registerHooks } from 'node:module'

registerHooks({
  resolve(specifier, context, next) {
    if (/^\.\.?\//.test(specifier) && !/\.[cm]?[jt]s$/.test(specifier) && context.parentURL?.includes('/src/')) {
      try {
        return next(`${specifier}.ts`, context)
      } catch {}
    }
    return next(specifier, context)
  },
})
