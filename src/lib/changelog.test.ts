// @vitest-environment node
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import changelogFromPlugin from 'virtual:muudatuste-logi'
import { describe, expect, it } from 'vitest'
import { et } from '../i18n/et'
import { MONTHS } from '../i18n/months'
import {
  CHANGELOG_SECTIONS,
  CHANGELOG_TITLE,
  CHANGELOG_URL,
  RELEASES_SHOWN,
  checkChangelog,
  extractChangelog,
  formatProblems,
  parseChangelog,
  parseReleaseDate,
  type ChangelogRelease,
} from './changelog'

const FILE = readFileSync(fileURLToPath(new URL('../../CHANGELOG.md', import.meta.url)), 'utf8')

/** A small file that follows every convention; each test below breaks one. */
const VALID = [
  '# Muudatuste logi',
  '',
  'Siin on kirjas muudatused. Logi järgib tava [Keep a Changelog](https://keepachangelog.com/en/2.0.0/).',
  '',
  '## 12. detsember 2026',
  '',
  'Kokkuvõte.',
  '',
  '### Lisatud',
  '',
  '- Uus asi.',
  '- Teine uus asi, [rakenduse aadress](https://jakobrosin.github.io/tallinna-valjumised/).',
  '',
  '### Parandatud',
  '',
  '- Viga. Nüüd töötab.',
  '',
  '## 28. oktoober 2026',
  '',
  '### Lisatud',
  '',
  '- Esimene versioon.',
  '',
].join('\n')

const check = (text: string) => checkChangelog(text, MONTHS)

/** The problems as "line: message" for compact assertions. */
const problems = (text: string) => check(text).map((p) => `${p.line}: ${p.message}`)

/** VALID with line `n` (from one) replaced by `lines`. */
function replaceLine(n: number, ...lines: string[]): string {
  const all = VALID.split('\n')
  all.splice(n - 1, 1, ...lines)
  return all.join('\n')
}

describe('parseReleaseDate', () => {
  it('reads a date written the Estonian way', () => {
    expect(parseReleaseDate('12. detsember 2026', MONTHS)).toEqual({ date: { year: 2026, month: 12, day: 12 } })
    expect(parseReleaseDate('1. jaanuar 2027', MONTHS)).toEqual({ date: { year: 2027, month: 1, day: 1 } })
    expect(parseReleaseDate('29. veebruar 2028', MONTHS)).toEqual({ date: { year: 2028, month: 2, day: 29 } })
  })
  it('says what is wrong with each other form', () => {
    const problem = (text: string) => {
      const r = parseReleaseDate(text, MONTHS)
      return 'problem' in r ? r.problem : ''
    }
    expect(problem('05. detsember 2026')).toMatch(/without a leading zero: "5\. detsember 2026"/)
    expect(problem('12. Detsember 2026')).toMatch(/"Detsember" is not a month name; use one of jaanuar, .*detsember, in lower case/)
    expect(problem('12. dets 2026')).toMatch(/"dets" is not a month name/)
    expect(problem('31. veebruar 2026')).toMatch(/is not a real date/)
    expect(problem('29. veebruar 2026')).toMatch(/is not a real date/)
    expect(problem('2026-12-12')).toMatch(/is not a date written as "## 12\. detsember 2026"/)
    expect(problem('12 detsember 2026')).toMatch(/is not a date written as/)
    expect(problem('12. detsember 2026, versioon 2')).toMatch(/is not a date written as/)
    expect(problem('Avaldamata')).toMatch(/there is no "Avaldamata" section: .* today's date/)
    expect(problem('Unreleased')).toMatch(/there is no "Unreleased" section/)
  })
})

describe('checkChangelog', () => {
  it('finds nothing wrong with a file that follows the conventions', () => {
    expect(check(VALID)).toEqual([])
  })
  it('accepts a byte-order mark, CRLF line ends, a release without a summary and every section in order', () => {
    const all = CHANGELOG_SECTIONS.flatMap((name) => [`### ${name}`, '', `- ${name} muudatus.`, ''])
    const text = ['# Muudatuste logi', '', '## 12. detsember 2026', '', ...all].join('\r\n')
    expect(check(`﻿${text}`)).toEqual([])
  })

  describe('the title', () => {
    it('must be the first line', () => {
      expect(problems(replaceLine(1, '# Changelog'))).toEqual(['1: the first line must be "# Muudatuste logi".'])
      expect(problems(`\n${VALID}`)).toContain('1: the first line must be "# Muudatuste logi".')
    })
    it('is the only level-one heading', () => {
      expect(problems(replaceLine(7, '# Teine pealkiri'))).toEqual(['7: only the first line is a level-one heading ("# Muudatuste logi").'])
    })
  })

  describe('releases', () => {
    it('there must be at least one', () => {
      expect(problems('# Muudatuste logi\n\nSissejuhatus.\n')).toEqual([
        '4: there is no release; add a heading such as "## 12. detsember 2026" with a section and a list.',
      ])
    })
    it('a heading must be a real date in the Estonian form', () => {
      expect(problems(replaceLine(5, '## 2026-12-12'))).toEqual([
        '5: the release heading "2026-12-12" is not a date written as "## 12. detsember 2026" (day, full stop, month as a word in lower case, year).',
      ])
      expect(problems(replaceLine(5, '## 31. november 2026'))).toEqual(['5: "31. november 2026" is not a real date.'])
      expect(problems(replaceLine(18, '## 08. oktoober 2026'))[0]).toMatch(/^18: write the day without a leading zero/)
    })
    it('has no „Avaldamata“ section', () => {
      expect(problems(replaceLine(5, '## Avaldamata'))[0]).toMatch(/^5: there is no "Avaldamata" section/)
    })
    it('must be newest first', () => {
      expect(problems(replaceLine(18, '## 13. detsember 2026'))).toEqual([
        '18: the release "13. detsember 2026" is newer than "12. detsember 2026" above it; the newest release comes first.',
      ])
    })
    it('must not appear twice', () => {
      expect(problems(replaceLine(18, '## 12. detsember 2026'))).toEqual([
        '18: the release "12. detsember 2026" appears twice; put its changes under one heading.',
      ])
    })
    it('must have a section', () => {
      expect(problems(`${VALID}\n## 1. oktoober 2026\n\nAinult kokkuvõte.\n`)).toEqual([
        '24: the release "1. oktoober 2026" has no section; add one, such as "### Lisatud", with a list.',
      ])
    })
    it('has at most one summary paragraph', () => {
      expect(problems(replaceLine(7, 'Kokkuvõte.', '', 'Teine lõik.'))).toEqual([
        '9: the release "12. detsember 2026" has more than one summary paragraph; keep the summary to one paragraph of one or two sentences.',
      ])
    })
    it('has no list before its first section', () => {
      expect(problems(replaceLine(7, '- Lahtine punkt.'))).toEqual([
        '7: this list has no section; put it under a section heading such as "### Lisatud".',
      ])
    })
  })

  describe('the introduction', () => {
    it('is paragraphs only', () => {
      expect(problems(replaceLine(3, '- punkt'))).toEqual([
        '3: the introduction is paragraphs only; changes go in a list under a release and a section.',
      ])
      expect(problems(replaceLine(3, '### Lisatud'))).toEqual([
        '3: the section "Lisatud" comes before any release; put it under a release heading such as "## 12. detsember 2026".',
      ])
    })
  })

  describe('sections', () => {
    it('only from the fixed set', () => {
      expect(problems(replaceLine(9, '### Uued asjad'))).toEqual([
        '9: "Uued asjad" is not a section name; use one of Lisatud, Muudetud, Iganenud, Eemaldatud, Parandatud, Turvalisus.',
      ])
      expect(problems(replaceLine(9, '### Added'))[0]).toMatch(/^9: "Added" is not a section name/)
    })
    it('in the fixed order', () => {
      const swapped = VALID.replace('### Lisatud\n\n- Uus asi.', '### Turvalisus\n\n- Uus asi.')
      expect(problems(swapped)).toEqual([
        '14: the section "Parandatud" must come before "Turvalisus"; the order is Lisatud, Muudetud, Iganenud, Eemaldatud, Parandatud, Turvalisus.',
      ])
    })
    it('each once per release', () => {
      expect(problems(replaceLine(14, '### Lisatud'))).toEqual([
        '14: the section "Lisatud" appears twice in "12. detsember 2026"; merge the two lists.',
      ])
    })
    it('never empty', () => {
      expect(problems(replaceLine(16, ''))).toEqual([
        '14: the section "Parandatud" is empty; give it a list of changes or remove the heading.',
      ])
      expect(problems(`${VALID}\n### Parandatud\n`)).toEqual([
        '24: the section "Parandatud" is empty; give it a list of changes or remove the heading.',
      ])
    })
    it('followed by a bulleted list, not a numbered one', () => {
      expect(problems(replaceLine(16, '1. Viga.'))).toEqual([
        '16: the section "Parandatud" needs a bulleted list: start each item with "- ".',
      ])
    })
    it('followed by its list first, not a paragraph', () => {
      expect(problems(replaceLine(16, 'Lõik.', '', '- Viga.'))).toEqual([
        '16: the section "Parandatud" must start with its list; move this text into a list item.',
      ])
    })
    it('followed by exactly one list and nothing else', () => {
      expect(problems(replaceLine(16, '- Viga.', '', 'Lõik pärast loendit.'))).toEqual([
        '18: the section "Parandatud" must be followed by one list and nothing else; make this a list item or remove it.',
      ])
      expect(problems(replaceLine(16, '- Viga.', '1. Teine loend.'))).toEqual([
        '17: the section "Parandatud" must be followed by one list and nothing else; make this a list item or remove it.',
      ])
    })
    it('a blank line between two items keeps one list', () => {
      expect(check(replaceLine(16, '- Viga.', '', '- Teine viga.'))).toEqual([])
    })
    it('no heading deeper than a section', () => {
      expect(problems(replaceLine(10, '#### Alamjaotis'))).toContain(
        '10: headings go no deeper than "###" (a section name such as "### Lisatud").',
      )
    })
    it('a space after the "#" characters', () => {
      expect(problems(replaceLine(14, '###Parandatud'))).toContain('14: put a space after the "#" characters of a heading.')
    })
  })

  describe('nothing but text and links', () => {
    it('no tables', () => {
      expect(problems(replaceLine(16, '| Muudatus | Kuupäev |', '| --- | --- |'))).toEqual(
        expect.arrayContaining(['16: tables are not allowed; write each change as a list item.', '17: tables are not allowed; write each change as a list item.']),
      )
      expect(problems(replaceLine(16, 'Muudatus | Kuupäev', '--- | ---'))).toContain(
        '17: tables are not allowed; write each change as a list item.',
      )
    })
    it('no images', () => {
      expect(problems(replaceLine(16, '- ![Ekraanipilt](https://example.com/pilt.png)'))).toContain(
        '16: images are not allowed; describe the change in words.',
      )
    })
    it('no emoji or pictographs', () => {
      expect(problems(replaceLine(16, '- Kiirem 🚀'))).toEqual(['16: emoji and pictographs are not allowed ("🚀"); say it in words.'])
      expect(problems(replaceLine(16, '- Valmis ✅'))[0]).toMatch(/^16: emoji and pictographs are not allowed/)
      expect(problems(replaceLine(14, '### Parandatud ✔️'))[0]).toMatch(/^14: emoji and pictographs are not allowed/)
    })
    it('no raw HTML, comments included', () => {
      expect(problems(replaceLine(16, '- Viga <b>parandatud</b>.'))).toEqual(['16: raw HTML is not allowed ("<b>"); write plain text.'])
      expect(problems(replaceLine(16, '- Viga.<br>'))).toEqual(['16: raw HTML is not allowed ("<br>"); write plain text.'])
      expect(problems(replaceLine(16, '<!-- märkus -->'))).toContain('16: raw HTML is not allowed ("<!--"); write plain text.')
      expect(problems(replaceLine(16, '- Kui 2 < 3 ja 5 > 4, on kõik hästi.'))).toEqual([])
    })
    it('every link is https', () => {
      expect(problems(replaceLine(16, '- Vaata [Tallinna avalikke andmeid](http://transport.tallinn.ee/).'))).toEqual([
        '16: the link to http://transport.tallinn.ee/ must use https.',
      ])
      expect(problems(replaceLine(16, '- [Peatus](/stop/1013)'))).toEqual([
        '16: write a link as [text](https://…): text in square brackets, then a full https address in parentheses.',
      ])
      expect(problems(replaceLine(16, '- [Skript](javascript:alert(1))'))[0]).toMatch(/^16: write a link as \[text\]\(https:\/\/…\)/)
    })
    it('links are written [text](https://…), never as a bare or angle-bracket address', () => {
      expect(problems(replaceLine(16, '- Uus aadress on https://jakobrosin.github.io/tallinna-valjumised/.'))).toEqual([
        '16: write an address as a link, [text](https://…), with text that names its target.',
      ])
      expect(problems(replaceLine(16, '- Uus aadress <https://jakobrosin.github.io/>'))).toEqual([
        '16: write the link as [text](https://…), with text that names its target.',
      ])
    })
    it('link text names its target', () => {
      expect(problems(replaceLine(16, '- Uus aadress on [siin](https://jakobrosin.github.io/).'))).toEqual([
        '16: the link text "siin" does not say where it leads; name the target, for example the site or page.',
      ])
    })
  })

  it('reports every problem, in line order', () => {
    const text = replaceLine(1, '# Changelog').replace('### Parandatud', '### Vead').replace('- Esimene versioon.', '- Esimene 🎉')
    expect(check(text).map((p) => p.line)).toEqual([1, 14, 22])
  })
})

describe('formatProblems', () => {
  it('names the file, where to read the conventions, and each line with what to fix', () => {
    expect(formatProblems([{ line: 5, message: 'x.' }, { line: 9, message: 'y.' }])).toBe(
      'CHANGELOG.md does not follow its conventions (see „Muudatuste logi“ in README.md):\n  line 5: x.\n  line 9: y.',
    )
  })
})

describe('extractChangelog', () => {
  it('keeps the releases and leaves out the title and the introduction', () => {
    const { markdown, older } = extractChangelog(VALID, MONTHS)
    expect(markdown.startsWith('## 12. detsember 2026\n')).toBe(true)
    expect(markdown).not.toContain('Muudatuste logi')
    expect(markdown).not.toContain('Keep a Changelog')
    expect(markdown.endsWith('- Esimene versioon.')).toBe(true)
    expect(older).toBe(false)
  })
  it('keeps the newest ten and says older ones were left out', () => {
    const releases = Array.from({ length: 12 }, (_, i) => `## ${28 - i}. november 2026\n\n### Lisatud\n\n- Muudatus ${28 - i}.\n`)
    const text = `# Muudatuste logi\n\n${releases.join('\n')}`
    const ten = extractChangelog(text, MONTHS)
    expect(ten.older).toBe(true)
    expect(parseChangelog(ten.markdown).map((r) => r.date)).toEqual(
      Array.from({ length: RELEASES_SHOWN }, (_, i) => `${28 - i}. november 2026`),
    )
    expect(ten.markdown).not.toContain('18. november')
    const exactlyTen = extractChangelog(`# Muudatuste logi\n\n${releases.slice(0, 10).join('\n')}`, MONTHS)
    expect(exactlyTen.older).toBe(false)
  })
  it('fails loudly, with every problem, when the file breaks a convention', () => {
    expect(() => extractChangelog(replaceLine(5, '## Avaldamata'), MONTHS)).toThrow(
      /^CHANGELOG\.md does not follow its conventions .*\n {2}line 5: there is no "Avaldamata" section/,
    )
    expect(() => extractChangelog('# Muudatuste logi\n', MONTHS)).toThrow(/there is no release/)
    expect(() => extractChangelog('', MONTHS)).toThrow(/line 1: the first line must be "# Muudatuste logi"/)
  })
})

describe('parseChangelog', () => {
  it('gives each release its date, summary and sections with their items', () => {
    expect(parseChangelog(extractChangelog(VALID, MONTHS).markdown)).toEqual<ChangelogRelease[]>([
      {
        date: '12. detsember 2026',
        summary: 'Kokkuvõte.',
        sections: [
          {
            name: 'Lisatud',
            items: [
              { paragraphs: ['Uus asi.'] },
              { paragraphs: ['Teine uus asi, [rakenduse aadress](https://jakobrosin.github.io/tallinna-valjumised/).'] },
            ],
          },
          { name: 'Parandatud', items: [{ paragraphs: ['Viga. Nüüd töötab.'] }] },
        ],
      },
      { date: '28. oktoober 2026', summary: null, sections: [{ name: 'Lisatud', items: [{ paragraphs: ['Esimene versioon.'] }] }] },
    ])
  })
  it('keeps markup it does not know as plain text', () => {
    const [release] = parseChangelog('## 1. mai 2027\n\n### Lisatud\n\n- **rasvane** ja `kood`\n')
    expect(release.sections[0].items).toEqual([{ paragraphs: ['**rasvane** ja `kood`'] }])
  })
})

describe('the real CHANGELOG.md', () => {
  it('follows every convention', () => {
    const found = check(FILE)
    expect(found, formatProblems(found)).toEqual([])
  })
  it('is what the build puts in the bundle', () => {
    expect(changelogFromPlugin).toEqual(extractChangelog(FILE, MONTHS))
    expect(changelogFromPlugin.markdown).not.toContain('Keep a Changelog')
  })
  it('the page gets the file\'s releases in the file\'s order, newest first, at most ten, each with a section', () => {
    const releases = parseChangelog(changelogFromPlugin.markdown)
    const headings = FILE.split('\n').flatMap((line) => (line.startsWith('## ') ? [line.slice(3)] : []))
    expect(releases.map((r) => r.date)).toEqual(headings.slice(0, RELEASES_SHOWN))
    expect(changelogFromPlugin.older).toBe(headings.length > RELEASES_SHOWN)
    for (const r of releases) expect(r.sections.length, r.date).toBeGreaterThan(0)
  })
  it('its title is the page heading, and its dates use the footer date\'s month names', () => {
    expect(CHANGELOG_TITLE).toBe(et.changelog.title)
    expect(FILE.split('\n')[0]).toBe(`# ${et.changelog.title}`)
    expect(et.months).toBe(MONTHS)
    expect(et.version({ year: 2026, month: 12, day: 12 })).toBe('Versioon 12. detsember 2026')
  })
  it('the full file is linked at its address in the public repository, by https', () => {
    expect(CHANGELOG_URL).toBe('https://github.com/jakobrosin/tallinna-valjumised/blob/main/CHANGELOG.md')
  })
})
