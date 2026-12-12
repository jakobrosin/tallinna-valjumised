import { test as base, expect } from '@playwright/test'
import { PAGES_ORIGIN, PAGES_PREFIX } from './site.ts'

/**
 * Every test in the sub-path suite fails if anything, a page or the service
 * worker, asks this origin for an address outside the prefix: on GitHub
 * Pages that address belongs to another site, so a request there is a path
 * that missed the prefix. The check is automatic, so no test can forget it.
 */
export const test = base.extend<{ outsidePrefix: string[] }>({
  outsidePrefix: [
    async ({ context }, use) => {
      const outside: string[] = []
      context.on('request', (request) => {
        const url = new URL(request.url())
        if (url.origin === PAGES_ORIGIN && !url.pathname.startsWith(PAGES_PREFIX)) outside.push(url.pathname)
      })
      await use(outside)
      expect(outside, 'requests to this origin outside the prefix').toEqual([])
    },
    { auto: true },
  ],
})

export { expect }

/** An address under the prefix: `at('stop/1013')` is "/tallinna-valjumised/stop/1013". */
export function at(path = ''): string {
  return `${PAGES_PREFIX}${path}`
}
