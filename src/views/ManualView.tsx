import { Fragment, useEffect, useRef, type MouseEvent, type RefObject } from 'react'
import changelog from 'virtual:muudatuste-logi'
import manualText from 'virtual:kasutusjuhend'
import { BackLink } from '../components/BackLink'
import { t } from '../i18n'
import { CHANGELOG_URL, parseChangelog, type ChangelogRelease } from '../lib/changelog'
import { parseManual, splitInline, type ManualBlock, type ManualListItem } from '../lib/manual'

/**
 * The manual's blocks, worked out once. The text is the part of README.md
 * between its markers, put into the bundle at build time, so the page works
 * cold and offline like the rest of the shell.
 */
const BLOCKS: readonly ManualBlock[] = parseManual(manualText)

/**
 * The newest releases from CHANGELOG.md, checked against the file's
 * conventions and cut to the newest ten at build time (vite.config.ts).
 */
const RELEASES: readonly ChangelogRelease[] = parseChangelog(changelog.markdown)

/** The changelog heading's id, the jump link's fragment. */
const CHANGELOG_ID = 'muudatuste-logi'

/**
 * The user manual (Jakob, 12 December 2026): the Back link, the level-one
 * heading "Kasutusjuhend", the link "Liigu muudatuste logi juurde", then the
 * manual's sections, each a level-two heading with its paragraphs and
 * lists, then the changelog: the level-two heading "Muudatuste logi", each
 * release a level-three heading with its date, its summary and its sections
 * as level-four headings with their lists. Everything is rendered as text,
 * never as HTML. No status region, no timers and nothing announced: the
 * page only reads. The README's own title heading and the changelog's title
 * and introduction are not shown; the page's own headings carry them.
 */
export function ManualView({
  headingRef,
  onBack,
}: {
  headingRef: RefObject<HTMLHeadingElement | null>
  onBack: () => void
}) {
  const changelogRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    document.title = t.manual.documentTitle
  }, [])

  /**
   * The jump link moves focus to the changelog heading and scrolls it into
   * view, without changing the address or adding a history entry: a hash
   * entry would make the first Back do nothing (the reason the old skip link
   * was removed). Focus is set here rather than by the browser, so it also
   * moves where the browser does not focus the link on a click or tap
   * (WebKit). Modifier clicks keep the browser's own behaviour.
   */
  const onJump = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
    e.preventDefault()
    const heading = changelogRef.current
    if (!heading) return
    heading.focus({ preventScroll: true })
    heading.scrollIntoView({ block: 'start' })
  }

  return (
    <>
      <BackLink onBack={onBack} />
      <h1 ref={headingRef} tabIndex={-1}>
        {t.manual.title}
      </h1>
      <a href={`#${CHANGELOG_ID}`} className="jump-link" onClick={onJump}>
        {t.changelog.jumpLink}
      </a>
      <div className="manual">
        {BLOCKS.map((block, i) => (
          <Block key={i} block={block} />
        ))}
      </div>
      <div className="manual changelog">
        <h2 id={CHANGELOG_ID} ref={changelogRef} tabIndex={-1}>
          {t.changelog.title}
        </h2>
        {RELEASES.map((release) => (
          <Release key={release.date} release={release} />
        ))}
        {changelog.older && (
          <p>
            {t.changelog.older.before}
            <a href={CHANGELOG_URL} rel="noopener noreferrer">
              {t.changelog.older.link}
            </a>
            {t.changelog.older.after}
          </p>
        )}
      </div>
    </>
  )
}

/** One release: its date as a level-three heading, its summary, its sections as level-four headings with their lists. */
function Release({ release }: { release: ChangelogRelease }) {
  return (
    <>
      <h3>{release.date}</h3>
      {release.summary !== null && (
        <p>
          <Inline text={release.summary} />
        </p>
      )}
      {release.sections.map((section) => (
        <Fragment key={section.name}>
          <h4>{section.name}</h4>
          <ul>
            {section.items.map((item, i) => (
              <Item key={i} item={item} />
            ))}
          </ul>
        </Fragment>
      ))}
    </>
  )
}

function Block({ block }: { block: ManualBlock }) {
  switch (block.kind) {
    case 'heading':
      // The level-one heading is the README's title; the page's own h1 says it.
      return block.level === 1 ? null : <h2>{block.text}</h2>
    case 'paragraph':
      return (
        <p>
          <Inline text={block.text} />
        </p>
      )
    case 'list': {
      const items = block.items.map((item, i) => <Item key={i} item={item} />)
      return block.ordered ? <ol start={block.start === 1 ? undefined : block.start}>{items}</ol> : <ul>{items}</ul>
    }
  }
}

function Item({ item }: { item: ManualListItem }) {
  if (item.paragraphs.length === 1) {
    return (
      <li>
        <Inline text={item.paragraphs[0]} />
      </li>
    )
  }
  return (
    <li>
      {item.paragraphs.map((text, i) => (
        <p key={i}>
          <Inline text={text} />
        </p>
      ))}
    </li>
  )
}

/**
 * A paragraph's text with its links. A link leads to an outside page
 * (Apple's or Google's help, or one named in the changelog), so it is an
 * ordinary link the browser opens; the text around it is rendered as text.
 */
function Inline({ text }: { text: string }) {
  return (
    <>
      {splitInline(text).map((part, i) =>
        part.href ? (
          <a key={i} href={part.href} rel="noopener noreferrer">
            {part.text}
          </a>
        ) : (
          part.text
        ),
      )}
    </>
  )
}
