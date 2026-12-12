/**
 * The sub-path smoke suite's site: where the build goes, the prefix it is
 * built for, and the port the GitHub Pages imitation listens on. Shared by
 * playwright.pages.config.ts, the server and the tests, so they cannot
 * disagree. Not 4173 (the owner's device preview) and not 4183 (the main
 * browser tests).
 */
export const PAGES_PREFIX = '/tallinna-valjumised/'
export const PAGES_PORT = 4193
export const PAGES_OUT_DIR = 'dist-pages'
export const PAGES_ORIGIN = `http://localhost:${PAGES_PORT}`
