import { registerSW } from 'virtual:pwa-register'
import { updateCheckDue } from '../lib/updateCheck'

/**
 * Registers the service worker through the plugin's module, so no inline
 * or extra script is needed and the CSP stays strict. iOS usually resumes a
 * Home Screen app instead of relaunching it, so without a check a new
 * version could take days to arrive; the worker is asked for an update each
 * time the page becomes visible, at most once an hour.
 *
 * No reload and no prompt, so nothing the person is reading or listening
 * to is replaced under them: the new
 * worker takes over in the background (skipWaiting and clientsClaim) and
 * the new version is used from the next launch or reload. A running page
 * keeps its shell and its in-memory stop list. The no-op `onNeedReload`
 * stops the module from reloading the page itself, which it does by
 * default in autoUpdate mode.
 */
export function registerServiceWorker(): void {
  let lastCheck: number | null = null
  registerSW({
    immediate: true,
    onNeedReload: () => {},
    onRegisteredSW: (_url, registration) => {
      if (!registration) return
      lastCheck = Date.now()
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return
        const now = Date.now()
        if (!updateCheckDue(now, lastCheck)) return
        lastCheck = now
        // Offline, or the server is unreachable: try again on a later return.
        registration.update().catch(() => {
          lastCheck = null
        })
      })
    },
  })
}
