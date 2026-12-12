import type { MouseEvent } from 'react'
import { manualPath } from '../app/router'
import { t } from '../i18n'
import { BUILD_DATE } from '../lib/buildDate'

/**
 * The footer landmark at the end of every screen: first the link
 * "Kasutusjuhend" to the user manual (Jakob, 12 December 2026), then the app
 * name, which has no banner before the heading (Jakob, 12 December 2026: the
 * level-one heading is the first thing on the page), and the build date
 * (decision D10), so a tester can tell which version is running:
 * "Tallinna väljumised. Versioon 12. detsember 2026". The date is fixed at
 * build time; nothing reloads.
 *
 * On the manual page itself there is no link (`onManual` is not given): a
 * link to the page one is on would be a dead end, and plain text would
 * repeat the heading.
 *
 * The link is a real link to the manual's address, so modifier clicks and
 * "open in new tab" keep working; a plain activation goes through the app's
 * history handling so Back from the manual returns focus to this link.
 */
export function AppFooter({ onManual }: { onManual?: () => void }) {
  return (
    <footer className="app-footer">
      {onManual && (
        <a
          href={manualPath()}
          className="footer-link"
          data-manual-link=""
          onClick={(e: MouseEvent<HTMLAnchorElement>) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
            e.preventDefault()
            onManual()
          }}
        >
          {t.manual.footerLink}
        </a>
      )}
      <p>{t.footer(BUILD_DATE)}</p>
    </footer>
  )
}
