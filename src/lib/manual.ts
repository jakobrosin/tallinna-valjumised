/**
 * The user manual's single source is README.md, between two HTML comment
 * markers on their own lines. `extractManual` runs at build time (the
 * `kasutusjuhend` plugin in vite.config.ts), so only the manual, never the
 * technical documentation after it, reaches the bundle; `parseManual` runs
 * in the page and turns that text into blocks that the view renders as
 * text, never as HTML.
 *
 * The parser understands exactly the subset the manual and the changelog
 * use: headings of the levels the caller allows, paragraphs, ordered lists,
 * unordered lists and blank lines, and inside a paragraph or list item one
 * inline construct, a link written as [text](https://address). Anything
 * else (other heading levels, quotes, code, tables, emphasis, links to
 * anything but https) is kept as plain text, markup characters included.
 * The changelog (src/lib/changelog.ts) uses the same core, `parseBlocks`.
 */

export const MANUAL_START = '<!-- kasutusjuhend:algus -->'
export const MANUAL_END = '<!-- kasutusjuhend:lõpp -->'

/**
 * The text between the two markers, trimmed. Throws, and so fails the
 * build, when either marker is missing, appears twice, is not on a line of
 * its own, or the end comes before the start, or when nothing is between
 * them.
 */
export function extractManual(readme: string): string {
  const lines = readme.replace(/^﻿/, '').split(/\r?\n/)
  const at = (marker: string): number => {
    const found = lines.flatMap((line, i) => (line.trim() === marker ? [i] : []))
    if (found.length === 0) {
      const inline = lines.some((line) => line.includes(marker))
      throw new Error(
        inline
          ? `README.md: the marker ${marker} must be on a line of its own.`
          : `README.md: the marker ${marker} is missing.`,
      )
    }
    if (found.length > 1) throw new Error(`README.md: the marker ${marker} appears ${found.length} times.`)
    return found[0]
  }
  const start = at(MANUAL_START)
  const end = at(MANUAL_END)
  if (end < start) throw new Error(`README.md: ${MANUAL_END} comes before ${MANUAL_START}.`)
  const text = lines
    .slice(start + 1, end)
    .join('\n')
    .trim()
  if (text === '') throw new Error('README.md: the manual between the markers is empty.')
  return text
}

/** One list item: its first paragraph, and any further paragraphs indented under it. */
export interface ManualListItem {
  paragraphs: string[]
}

/**
 * A block of the manual. `##` becomes a level-one heading (the manual's
 * title, which the page takes from the strings module instead) and `###`
 * a level-two heading.
 */
export type ManualBlock =
  | { kind: 'heading'; level: 1 | 2; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; ordered: boolean; start: number; items: ManualListItem[] }

/**
 * A block of the shared markdown subset, as `parseBlocks` reads it: a
 * heading keeps its number of `#` characters as `depth`, and every block
 * records the line it starts on (counted from one), so a checker can say
 * where a problem is. The manual (`parseManual`) and the changelog
 * (src/lib/changelog.ts) are both read with it.
 */
export type MarkdownBlock =
  | { kind: 'heading'; depth: number; text: string; line: number }
  | { kind: 'paragraph'; text: string; line: number }
  | { kind: 'list'; ordered: boolean; start: number; items: ManualListItem[]; line: number }

const HEADING = /^(#{1,6}) +(.+?)\s*$/
const UNORDERED = /^[-*] +(.*)$/
const ORDERED = /^(\d{1,9})\. +(.*)$/
/** A continuation of a list item is indented by at least two spaces (or a tab). */
const INDENTED = /^(?: {2,}|\t)(.*)$/

function listItemStart(line: string): { ordered: boolean; number: number; text: string } | null {
  const u = UNORDERED.exec(line)
  if (u) return { ordered: false, number: 1, text: u[1].trim() }
  const o = ORDERED.exec(line)
  if (o) return { ordered: true, number: Number(o[1]), text: o[2].trim() }
  return null
}

/**
 * The shared core: markdown as blocks. Only headings whose number of `#`
 * characters is in `headingDepths` are headings; any other heading line is
 * kept as paragraph text, markup characters included. Lines of one
 * paragraph are joined with a space. A list runs while its lines are items
 * of the same kind; a blank line between two such items does not end it. A
 * line indented under an item continues that item's paragraph, or starts a
 * new paragraph inside the item when a blank line came before it.
 */
export function parseBlocks(markdown: string, headingDepths: readonly number[]): MarkdownBlock[] {
  const lines = markdown.replace(/^\uFEFF/, '').split(/\r?\n/)
  const blocks: MarkdownBlock[] = []
  let paragraph: string[] = []
  let paragraphLine = 0
  let list: Extract<MarkdownBlock, { kind: 'list' }> | null = null
  /** A blank line was seen since the last line that belonged to the open list. */
  let blankInList = false

  const endParagraph = () => {
    if (paragraph.length > 0) blocks.push({ kind: 'paragraph', text: paragraph.join(' '), line: paragraphLine })
    paragraph = []
  }
  const endList = () => {
    list = null
    blankInList = false
  }

  lines.forEach((raw, index) => {
    const lineNumber = index + 1
    const line = raw.replace(/\s+$/, '')
    if (line.trim() === '') {
      endParagraph()
      if (list) blankInList = true
      return
    }

    if (list) {
      const open: Extract<MarkdownBlock, { kind: 'list' }> = list
      const indented = INDENTED.exec(line)
      if (indented && indented[1].trim() !== '') {
        const item = open.items[open.items.length - 1]
        const text = indented[1].trim()
        if (blankInList) item.paragraphs.push(text)
        else item.paragraphs[item.paragraphs.length - 1] += ` ${text}`
        blankInList = false
        return
      }
      const start = listItemStart(line)
      if (start && start.ordered === open.ordered) {
        open.items.push({ paragraphs: [start.text] })
        blankInList = false
        return
      }
      endList()
    }

    const heading = HEADING.exec(line)
    if (heading && headingDepths.includes(heading[1].length)) {
      endParagraph()
      blocks.push({ kind: 'heading', depth: heading[1].length, text: heading[2], line: lineNumber })
      return
    }

    const start = listItemStart(line)
    if (start) {
      endParagraph()
      const opened: Extract<MarkdownBlock, { kind: 'list' }> = {
        kind: 'list',
        ordered: start.ordered,
        start: start.number,
        items: [{ paragraphs: [start.text] }],
        line: lineNumber,
      }
      blocks.push(opened)
      list = opened
      return
    }

    if (paragraph.length === 0) paragraphLine = lineNumber
    paragraph.push(line.trim())
  })
  endParagraph()
  return blocks
}

/**
 * The manual's markdown as blocks: `##` and `###` are headings (levels one
 * and two on the page), every other heading level is plain text.
 */
export function parseManual(markdown: string): ManualBlock[] {
  return parseBlocks(markdown, [2, 3]).map((block): ManualBlock => {
    switch (block.kind) {
      case 'heading':
        return { kind: 'heading', level: block.depth === 2 ? 1 : 2, text: block.text }
      case 'paragraph':
        return { kind: 'paragraph', text: block.text }
      case 'list':
        return { kind: 'list', ordered: block.ordered, start: block.start, items: block.items }
    }
  })
}

/** A run of a paragraph's text: plain, or a link when `href` is set. */
export interface ManualInline {
  text: string
  href?: string
}

/** [text](https://address): the text has no brackets, the address no spaces or brackets. */
const LINK = /\[([^[\]]+)\]\((https:\/\/[^\s()<>"]+)\)/g

/**
 * Splits a paragraph's text into plain runs and links. Only https
 * addresses become links, so nothing in the text can produce a script or
 * data address; everything that does not match stays text as written.
 */
export function splitInline(text: string): ManualInline[] {
  const parts: ManualInline[] = []
  let last = 0
  for (const match of text.matchAll(LINK)) {
    const at = match.index
    if (at > last) parts.push({ text: text.slice(last, at) })
    parts.push({ text: match[1], href: match[2] })
    last = at + match[0].length
  }
  if (last < text.length) parts.push({ text: text.slice(last) })
  return parts
}
