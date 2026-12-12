import { useEffect, type RefObject } from 'react'
import manualText from 'virtual:kasutusjuhend'
import { BackLink } from '../components/BackLink'
import { t } from '../i18n'
import { parseManual, splitInline, type ManualBlock, type ManualListItem } from '../lib/manual'

/**
 * The manual's blocks, worked out once. The text is the part of README.md
 * between its markers, put into the bundle at build time, so the page works
 * cold and offline like the rest of the shell.
 */
const BLOCKS: readonly ManualBlock[] = parseManual(manualText)

/**
 * The user manual (Jakob, 12 December 2026): the Back link, the level-one
 * heading "Kasutusjuhend", then the manual's sections, each a level-two
 * heading with its paragraphs and lists. Everything is rendered as text,
 * never as HTML. No status region, no timers and nothing announced: the
 * page only reads. The README's own title heading is not shown, because the
 * level-one heading carries it.
 */
export function ManualView({
  headingRef,
  onBack,
}: {
  headingRef: RefObject<HTMLHeadingElement | null>
  onBack: () => void
}) {
  useEffect(() => {
    document.title = t.manual.documentTitle
  }, [])

  return (
    <>
      <BackLink onBack={onBack} />
      <h1 ref={headingRef} tabIndex={-1}>
        {t.manual.title}
      </h1>
      <div className="manual">
        {BLOCKS.map((block, i) => (
          <Block key={i} block={block} />
        ))}
      </div>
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
 * A paragraph's text with its links. A link leads to an outside help page
 * (Apple's or Google's), so it is an ordinary link the browser opens; the
 * text around it is rendered as text.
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
