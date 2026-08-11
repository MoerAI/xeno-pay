// Registers a happy-dom environment for component tests.
// Imported (side-effect only) as the FIRST import of a test file so that
// @testing-library/react binds a real `document` at module-evaluation time.
// Self-contained on purpose: works regardless of the cwd `bun test` runs from.
import { GlobalRegistrator } from '@happy-dom/global-registrator'

if (typeof document === 'undefined') {
  GlobalRegistrator.register({ url: 'http://localhost:3000' })
}

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
