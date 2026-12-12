import type { MouseEvent } from 'react'
import { homePath } from '../app/router'
import { t } from '../i18n'

/**
 * The one Back control. A real link to the home path, so modifier clicks
 * and "open in new tab" keep working; a plain activation goes through the
 * app's history handling so focus returns to the activated stop.
 */
export function BackLink({ onBack }: { onBack: () => void }) {
  return (
    <a
      href={homePath()}
      className="back-link"
      onClick={(e: MouseEvent<HTMLAnchorElement>) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
        e.preventDefault()
        onBack()
      }}
    >
      {t.back}
    </a>
  )
}
