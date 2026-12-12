/**
 * The changelog, „Muudatuste logi“ (Jakob, 12 December 2026). Its one
 * source is CHANGELOG.md in the repository root. The build (the
 * `muudatuste-logi` plugin in vite.config.ts) checks the whole file with
 * `checkChangelog`, fails on any problem, and puts only the newest releases
 * into the bundle (`extractChangelog`); the manual page reads them with
 * `parseChangelog` and renders them as text, never as HTML. The unit test
 * src/lib/changelog.test.ts runs the same check over the real file.
 *
 * The file's conventions (Keep a Changelog 2.0.0 with the house rules):
 * - the first line is "# Muudatuste logi", then introductory paragraphs;
 * - one "## " heading per release, newest first, the heading a date written
 *   out the Estonian way, "## 12. detsember 2026" (day without a leading
 *   zero, month as a word, year), no two the same, no „Avaldamata“ section;
 * - after a release heading an optional summary paragraph, then one or more
 *   "### " sections, only from `CHANGELOG_SECTIONS` and in that order;
 * - each section followed by exactly one bulleted list and nothing else;
 * - no tables, emoji, images or raw HTML anywhere, and every link written
 *   [text](https://…), with text that names its target.
 *
 * Imports carry their .ts extension because vite.config.ts loads this file
 * the Node way.
 */
import { calendarDate, type CalendarDate } from './calendarDate.ts'
import { parseBlocks, type ManualListItem } from './manual.ts'

/** The file's title, its first line after "# ". The page's heading (et.changelog.title) must say the same. */
export const CHANGELOG_TITLE = 'Muudatuste logi'

/** The only section names, in the only order they may appear in a release. */
export const CHANGELOG_SECTIONS = ['Lisatud', 'Muudetud', 'Iganenud', 'Eemaldatud', 'Parandatud', 'Turvalisus'] as const

/** How many of the newest releases the manual page shows; the rest are linked. */
export const RELEASES_SHOWN = 10

/** The public repository; the one place its address is written in the app. */
export const REPOSITORY_URL = 'https://github.com/jakobrosin/tallinna-valjumised'

/** The full changelog on GitHub, linked from the page when it shows only the newest releases. */
export const CHANGELOG_URL = `${REPOSITORY_URL}/blob/main/CHANGELOG.md`

/** A broken convention: the line it is on (counted from one) and what to do about it. */
export interface ChangelogProblem {
  line: number
  message: string
}

/** One section of a release: its name („Lisatud“ and so on) and its list. */
export interface ChangelogSection {
  name: string
  items: ManualListItem[]
}

/** One release as the page shows it: the date as written, the optional summary, the sections. */
export interface ChangelogRelease {
  date: string
  summary: string | null
  sections: ChangelogSection[]
}

/** What the build puts in the bundle: the newest releases' markdown, and whether older ones were left out. */
export interface ChangelogExtract {
  markdown: string
  older: boolean
}

const DATE = /^(\d{1,2})\. (\S+) (\d{4})$/u
const LINK_START = /(?<!!)\[[^[\]\n]*\]\(/g
const VALID_LINK = /^\[([^[\]]+)\]\((https:\/\/[^\s()<>"]+)\)/
const VALID_LINK_GLOBAL = /\[([^[\]]+)\]\((https:\/\/[^\s()<>"]+)\)/g
const IMAGE = /!\[[^\]]*\]\(/
const AUTOLINK = /<(?:https?:|mailto:|www\.)[^>]*>/i
const HTML = /<!--|<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>/
const TABLE = /^\s*\||^\s*:?-{3,}:?\s*\|/
const EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u{FE0F}\u{20E3}]/u
const BARE_ADDRESS = /\bhttps?:\/\/\S|\bwww\.\S/i
/** Link texts that say nothing about where the link leads. */
const VAGUE_LINK_TEXT = new Set([
  'siin',
  'siit',
  'link',
  'see',
  'seal',
  'vaata',
  'loe',
  'loe edasi',
  'loe lähemalt',
  'lisainfo',
  'rohkem',
  'here',
  'click here',
  'more',
  'read more',
])

const EXAMPLE_HEADING = '"## 12. detsember 2026"'

/**
 * Reads a release heading's text, "12. detsember 2026", as a calendar date,
 * or says what is wrong with it.
 */
export function parseReleaseDate(
  text: string,
  months: readonly string[],
): { date: CalendarDate } | { problem: string } {
  if (/^(avaldamata|unreleased)\b/i.test(text.trim())) {
    return {
      problem: `there is no "${text}" section: the app is published on every merge, so put the change under today's date, for example ${EXAMPLE_HEADING}.`,
    }
  }
  const m = DATE.exec(text)
  if (!m) {
    return {
      problem: `the release heading "${text}" is not a date written as ${EXAMPLE_HEADING} (day, full stop, month as a word in lower case, year).`,
    }
  }
  if (m[1].startsWith('0')) {
    return { problem: `write the day without a leading zero: "${Number(m[1])}. ${m[2]} ${m[3]}", not "${text}".` }
  }
  const month = months.indexOf(m[2]) + 1
  if (month === 0) {
    return { problem: `"${m[2]}" is not a month name; use one of ${months.join(', ')}, in lower case.` }
  }
  const date = calendarDate(Number(m[3]), month, Number(m[1]))
  if (!date) return { problem: `"${text}" is not a real date.` }
  return { date }
}

const dayNumber = (d: CalendarDate) => d.year * 10000 + d.month * 100 + d.day

/** Problems found on single lines: markup that is not allowed anywhere, and links. */
function lineProblems(line: string, lineNumber: number, index: number): ChangelogProblem[] {
  const problems: ChangelogProblem[] = []
  const add = (message: string) => problems.push({ line: lineNumber, message })

  if (TABLE.test(line)) add('tables are not allowed; write each change as a list item.')
  if (IMAGE.test(line)) add('images are not allowed; describe the change in words.')
  if (AUTOLINK.test(line)) add('write the link as [text](https://…), with text that names its target.')
  const html = HTML.exec(line)
  if (html) add(`raw HTML is not allowed ("${html[0]}"); write plain text.`)
  const emoji = EMOJI.exec(line)
  if (emoji) add(`emoji and pictographs are not allowed ("${emoji[0]}"); say it in words.`)

  const heading = /^(#+)(.*)$/.exec(line)
  if (heading) {
    const depth = heading[1].length
    if (heading[2] !== '' && !heading[2].startsWith(' ')) add('put a space after the "#" characters of a heading.')
    else if (depth >= 4) add('headings go no deeper than "###" (a section name such as "### Lisatud").')
    else if (depth === 1 && index > 0) add(`only the first line is a level-one heading ("# ${CHANGELOG_TITLE}").`)
  }

  for (const start of line.matchAll(LINK_START)) {
    const rest = line.slice(start.index)
    const valid = VALID_LINK.exec(rest)
    if (!valid) {
      const target = /\]\(([^)\s]*)/.exec(rest)?.[1] ?? ''
      add(
        target.startsWith('http://')
          ? `the link to ${target} must use https.`
          : 'write a link as [text](https://…): text in square brackets, then a full https address in parentheses.',
      )
    } else if (VAGUE_LINK_TEXT.has(valid[1].trim().toLowerCase())) {
      add(`the link text "${valid[1]}" does not say where it leads; name the target, for example the site or page.`)
    }
  }
  const withoutLinks = line.replace(VALID_LINK_GLOBAL, '').replace(/\[[^[\]]*\]\([^)]*\)/g, '').replace(AUTOLINK, '')
  if (BARE_ADDRESS.test(withoutLinks)) add('write an address as a link, [text](https://…), with text that names its target.')
  return problems
}

/**
 * Every place where the text breaks a convention, in line order. An empty
 * list means the file is fine. `months` are the month names of release
 * headings (src/i18n/months.ts).
 */
export function checkChangelog(text: string, months: readonly string[]): ChangelogProblem[] {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/)
  const problems: ChangelogProblem[] = []
  const add = (line: number, message: string) => problems.push({ line, message })

  if (lines[0]?.replace(/\s+$/, '') !== `# ${CHANGELOG_TITLE}`) {
    add(1, `the first line must be "# ${CHANGELOG_TITLE}".`)
  }
  lines.forEach((line, i) => problems.push(...lineProblems(line, i + 1, i)))

  const blocks = parseBlocks(text, [1, 2, 3])
  let releases = 0
  let previous: { date: CalendarDate; text: string } | null = null
  let release: { text: string; line: number; sections: number; summaries: number } | null = null
  let section: { name: string; line: number; lists: number; extra: boolean } | null = null
  let lastSectionIndex = -1

  const closeSection = () => {
    if (section && section.lists === 0) {
      add(section.line, `the section "${section.name}" is empty; give it a list of changes or remove the heading.`)
    }
    section = null
  }
  const closeRelease = () => {
    closeSection()
    if (release && release.sections === 0) {
      add(release.line, `the release "${release.text}" has no section; add one, such as "### Lisatud", with a list.`)
    }
    release = null
  }

  for (const block of blocks) {
    if (block.kind === 'heading' && block.depth === 1) continue // reported per line unless it is the title

    if (block.kind === 'heading' && block.depth === 2) {
      closeRelease()
      releases++
      release = { text: block.text, line: block.line, sections: 0, summaries: 0 }
      lastSectionIndex = -1
      const parsed = parseReleaseDate(block.text, months)
      if ('problem' in parsed) add(block.line, parsed.problem)
      else {
        if (previous && dayNumber(parsed.date) === dayNumber(previous.date)) {
          add(block.line, `the release "${block.text}" appears twice; put its changes under one heading.`)
        } else if (previous && dayNumber(parsed.date) > dayNumber(previous.date)) {
          add(block.line, `the release "${block.text}" is newer than "${previous.text}" above it; the newest release comes first.`)
        }
        previous = { date: parsed.date, text: block.text }
      }
      continue
    }

    if (!release) {
      // The introduction, between the title and the first release: paragraphs only.
      if (block.kind === 'heading') {
        add(block.line, `the section "${block.text}" comes before any release; put it under a release heading such as ${EXAMPLE_HEADING}.`)
      } else if (block.kind === 'list') {
        add(block.line, 'the introduction is paragraphs only; changes go in a list under a release and a section.')
      }
      continue
    }
    const open: { text: string; line: number; sections: number; summaries: number } = release

    if (block.kind === 'heading') {
      closeSection()
      open.sections++
      const index = (CHANGELOG_SECTIONS as readonly string[]).indexOf(block.text)
      if (index === -1) {
        add(block.line, `"${block.text}" is not a section name; use one of ${CHANGELOG_SECTIONS.join(', ')}.`)
      } else if (index === lastSectionIndex) {
        add(block.line, `the section "${block.text}" appears twice in "${open.text}"; merge the two lists.`)
      } else if (index < lastSectionIndex) {
        add(
          block.line,
          `the section "${block.text}" must come before "${CHANGELOG_SECTIONS[lastSectionIndex]}"; the order is ${CHANGELOG_SECTIONS.join(', ')}.`,
        )
      }
      if (index !== -1) lastSectionIndex = Math.max(lastSectionIndex, index)
      section = { name: block.text, line: block.line, lists: 0, extra: false }
      continue
    }

    const current = section as { name: string; line: number; lists: number; extra: boolean } | null
    if (!current) {
      if (block.kind === 'paragraph') {
        open.summaries++
        if (open.summaries === 2) {
          add(block.line, `the release "${open.text}" has more than one summary paragraph; keep the summary to one paragraph of one or two sentences.`)
        }
      } else {
        add(block.line, `this list has no section; put it under a section heading such as "### Lisatud".`)
      }
      continue
    }

    if (block.kind === 'list' && current.lists === 0) {
      // The first list, even after text that was already reported: the section is not empty.
      current.lists++
      if (block.ordered) add(block.line, `the section "${current.name}" needs a bulleted list: start each item with "- ".`)
      continue
    }
    if (current.lists === 0) {
      if (!current.extra) add(block.line, `the section "${current.name}" must start with its list; move this text into a list item.`)
      current.extra = true
      continue
    }
    add(
      block.line,
      `the section "${current.name}" must be followed by one list and nothing else; make this a list item or remove it.`,
    )
  }
  closeRelease()

  if (releases === 0) {
    add(lines.length, `there is no release; add a heading such as ${EXAMPLE_HEADING} with a section and a list.`)
  }
  return problems.sort((a, b) => a.line - b.line)
}

/** The problems as one message for a failed build or test. */
export function formatProblems(problems: readonly ChangelogProblem[], file = 'CHANGELOG.md'): string {
  return [
    `${file} does not follow its conventions (see „Muudatuste logi“ in README.md):`,
    ...problems.map((p) => `  line ${p.line}: ${p.message}`),
  ].join('\n')
}

/**
 * What the app shows: the markdown of the newest `limit` releases, without
 * the title and the introduction, and whether older releases were left
 * out. Throws, and so fails the build, when the file breaks a convention.
 */
export function extractChangelog(text: string, months: readonly string[], limit = RELEASES_SHOWN): ChangelogExtract {
  const problems = checkChangelog(text, months)
  if (problems.length > 0) throw new Error(formatProblems(problems))
  const lines = text.replace(/^﻿/, '').split(/\r?\n/)
  const starts = parseBlocks(text, [1, 2, 3]).flatMap((b) => (b.kind === 'heading' && b.depth === 2 ? [b.line - 1] : []))
  const end = starts.length > limit ? starts[limit] : lines.length
  return {
    markdown: lines.slice(starts[0], end).join('\n').trim(),
    older: starts.length > limit,
  }
}

/**
 * The releases as the page shows them. The text has passed
 * `checkChangelog` at build time, so this only collects: a "##" heading
 * starts a release, a paragraph before its first section is the summary, a
 * "###" heading starts a section and the list after it is its items.
 */
export function parseChangelog(markdown: string): ChangelogRelease[] {
  const releases: ChangelogRelease[] = []
  for (const block of parseBlocks(markdown, [2, 3])) {
    const release = releases.at(-1)
    if (block.kind === 'heading' && block.depth === 2) {
      releases.push({ date: block.text, summary: null, sections: [] })
    } else if (!release) {
      continue
    } else if (block.kind === 'heading') {
      release.sections.push({ name: block.text, items: [] })
    } else if (block.kind === 'paragraph' && release.sections.length === 0) {
      release.summary = release.summary === null ? block.text : `${release.summary} ${block.text}`
    } else if (block.kind === 'list' && release.sections.length > 0) {
      release.sections.at(-1)!.items.push(...block.items)
    }
  }
  return releases
}
