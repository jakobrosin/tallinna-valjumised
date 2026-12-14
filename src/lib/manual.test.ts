// @vitest-environment node
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import manualFromPlugin from 'virtual:kasutusjuhend'
import { describe, expect, it } from 'vitest'
import { et } from '../i18n/et'
import type { DepartureRow } from './departures'
import { DEFAULT_NEARBY_LIMIT, DEFAULT_RADIUS_METRES, NEARBY_ALL_WITHIN_METRES } from './geo'
import { PLACES } from './places'
import {
  MANUAL_END,
  MANUAL_START,
  extractManual,
  parseBlocks,
  parseManual,
  type ManualBlock,
  type MarkdownBlock,
  splitInline,
} from './manual'

const README = readFileSync(fileURLToPath(new URL('../../README.md', import.meta.url)), 'utf8')

const wrap = (body: string, before = 'Enne.', after = 'Pärast.') =>
  `${before}\n\n${MANUAL_START}\n${body}\n${MANUAL_END}\n\n${after}\n`

describe('extractManual', () => {
  it('returns the trimmed text between the markers and nothing around them', () => {
    expect(extractManual(wrap('\n## Kasutusjuhend\n\nTekst.\n'))).toBe('## Kasutusjuhend\n\nTekst.')
  })
  it('accepts a byte-order mark, CRLF line ends and spaces around a marker', () => {
    const text = `﻿Enne.\r\n  ${MANUAL_START}  \r\n## Kasutusjuhend\r\n${MANUAL_END}\r\n`
    expect(extractManual(text)).toBe('## Kasutusjuhend')
  })
  it('fails loudly when the start marker is missing', () => {
    expect(() => extractManual(`## Kasutusjuhend\n${MANUAL_END}\n`)).toThrow(/algus --> is missing/)
  })
  it('fails loudly when the end marker is missing', () => {
    expect(() => extractManual(`${MANUAL_START}\n## Kasutusjuhend\n`)).toThrow(/lõpp --> is missing/)
  })
  it('fails loudly when the markers are in the wrong order', () => {
    expect(() => extractManual(`${MANUAL_END}\n## Kasutusjuhend\n${MANUAL_START}\n`)).toThrow(/comes before/)
  })
  it('fails loudly when a marker is not on a line of its own', () => {
    expect(() => extractManual(`Tekst ${MANUAL_START}\n## Kasutusjuhend\n${MANUAL_END}\n`)).toThrow(/line of its own/)
  })
  it('fails loudly when a marker appears twice', () => {
    expect(() => extractManual(`${MANUAL_START}\n${MANUAL_START}\nTekst\n${MANUAL_END}\n`)).toThrow(/appears 2 times/)
  })
  it('fails loudly when nothing is between the markers', () => {
    expect(() => extractManual(`${MANUAL_START}\n\n${MANUAL_END}\n`)).toThrow(/empty/)
  })
  it('ignores a mention of a marker inside a line once the real markers are on lines of their own', () => {
    const text = `Märgend \`${MANUAL_START}\` algab juhendi.\n${MANUAL_START}\nTekst.\n${MANUAL_END}\n`
    expect(extractManual(text)).toBe('Tekst.')
  })
})

describe('parseManual', () => {
  it('reads "##" as the level-one title and "###" as level-two headings', () => {
    expect(parseManual('## Kasutusjuhend\n\n### Kuidas otsida\n')).toEqual<ManualBlock[]>([
      { kind: 'heading', level: 1, text: 'Kasutusjuhend' },
      { kind: 'heading', level: 2, text: 'Kuidas otsida' },
    ])
  })
  it('joins the lines of one paragraph with a space and splits paragraphs at blank lines', () => {
    expect(parseManual('Esimene rida\nteine rida.\n\nUus lõik.')).toEqual<ManualBlock[]>([
      { kind: 'paragraph', text: 'Esimene rida teine rida.' },
      { kind: 'paragraph', text: 'Uus lõik.' },
    ])
  })
  it('reads an ordered list and keeps a start number other than one', () => {
    expect(parseManual('1. Ava rakendus.\n2. Vali nupp.')).toEqual<ManualBlock[]>([
      { kind: 'list', ordered: true, start: 1, items: [{ paragraphs: ['Ava rakendus.'] }, { paragraphs: ['Vali nupp.'] }] },
    ])
    expect(parseManual('3. Kolmas.\n4. Neljas.')[0]).toMatchObject({ kind: 'list', ordered: true, start: 3 })
  })
  it('reads an unordered list with "-" or "*"', () => {
    expect(parseManual('- peatuse nimi;\n* kaugus sinust.')).toEqual<ManualBlock[]>([
      { kind: 'list', ordered: false, start: 1, items: [{ paragraphs: ['peatuse nimi;'] }, { paragraphs: ['kaugus sinust.'] }] },
    ])
  })
  it('ends a list at the next paragraph, with or without a blank line before it', () => {
    expect(parseManual('Kui näed teadet:\n\n- Põhjus: x.\n- Mida teha: y.\n\nKui näed teist teadet:\n- Põhjus: z.\nLõpp.')).toEqual<
      ManualBlock[]
    >([
      { kind: 'paragraph', text: 'Kui näed teadet:' },
      { kind: 'list', ordered: false, start: 1, items: [{ paragraphs: ['Põhjus: x.'] }, { paragraphs: ['Mida teha: y.'] }] },
      { kind: 'paragraph', text: 'Kui näed teist teadet:' },
      { kind: 'list', ordered: false, start: 1, items: [{ paragraphs: ['Põhjus: z.'] }] },
      { kind: 'paragraph', text: 'Lõpp.' },
    ])
  })
  it('keeps one list across a blank line between items of the same kind, and starts a new one for the other kind', () => {
    expect(parseManual('1. Üks.\n\n2. Kaks.\n- Täpp.')).toEqual<ManualBlock[]>([
      { kind: 'list', ordered: true, start: 1, items: [{ paragraphs: ['Üks.'] }, { paragraphs: ['Kaks.'] }] },
      { kind: 'list', ordered: false, start: 1, items: [{ paragraphs: ['Täpp.'] }] },
    ])
  })
  it('reads an indented line under an item as its continuation, or as a paragraph inside it after a blank line', () => {
    expect(parseManual('1. Vali nupp\n   „Share“.\n\n   Kui nuppu ei ole, vali „Page Menu“.\n2. Vali „Add“.')).toEqual<ManualBlock[]>([
      {
        kind: 'list',
        ordered: true,
        start: 1,
        items: [
          { paragraphs: ['Vali nupp „Share“.', 'Kui nuppu ei ole, vali „Page Menu“.'] },
          { paragraphs: ['Vali „Add“.'] },
        ],
      },
    ])
  })
  it('keeps every other construct as plain text, markup characters included', () => {
    const odd = [
      '# Esimene tase',
      '',
      '#### Neljas tase',
      '',
      '> Tsitaat',
      '',
      '```',
      'kood',
      '```',
      '',
      '| a | b |',
      '',
      '**rasvane** ja [link](https://example.com) ja <b>silt</b>',
      '',
      '-ilma tühikuta',
    ].join('\n')
    expect(parseManual(odd)).toEqual<ManualBlock[]>([
      { kind: 'paragraph', text: '# Esimene tase' },
      { kind: 'paragraph', text: '#### Neljas tase' },
      { kind: 'paragraph', text: '> Tsitaat' },
      { kind: 'paragraph', text: '``` kood ```' },
      { kind: 'paragraph', text: '| a | b |' },
      { kind: 'paragraph', text: '**rasvane** ja [link](https://example.com) ja <b>silt</b>' },
      { kind: 'paragraph', text: '-ilma tühikuta' },
    ])
  })
  it('gives nothing for empty input and ignores trailing spaces and CRLF', () => {
    expect(parseManual('')).toEqual([])
    expect(parseManual('\n\n')).toEqual([])
    expect(parseManual('Tekst.  \r\n\r\n### Pealkiri  \r\n')).toEqual<ManualBlock[]>([
      { kind: 'paragraph', text: 'Tekst.' },
      { kind: 'heading', level: 2, text: 'Pealkiri' },
    ])
  })
})

describe('parseBlocks, the core shared with the changelog', () => {
  it('keeps the number of "#" as depth and the line each block starts on', () => {
    const text = ['# Logi', '', 'Sissejuhatus', 'jätkub.', '', '## 12. detsember 2026', '### Lisatud', '', '- Üks.', '  jätk', '- Kaks.', '', '1. Number.'].join('\n')
    expect(parseBlocks(text, [1, 2, 3])).toEqual<MarkdownBlock[]>([
      { kind: 'heading', depth: 1, text: 'Logi', line: 1 },
      { kind: 'paragraph', text: 'Sissejuhatus jätkub.', line: 3 },
      { kind: 'heading', depth: 2, text: '12. detsember 2026', line: 6 },
      { kind: 'heading', depth: 3, text: 'Lisatud', line: 7 },
      { kind: 'list', ordered: false, start: 1, items: [{ paragraphs: ['Üks. jätk'] }, { paragraphs: ['Kaks.'] }], line: 9 },
      { kind: 'list', ordered: true, start: 1, items: [{ paragraphs: ['Number.'] }], line: 13 },
    ])
  })
  it('keeps a heading of a level the caller did not allow as paragraph text', () => {
    expect(parseBlocks('#### Neljas\n\n## Teine', [2])).toEqual<MarkdownBlock[]>([
      { kind: 'paragraph', text: '#### Neljas', line: 1 },
      { kind: 'heading', depth: 2, text: 'Teine', line: 3 },
    ])
  })
  it('counts lines after a byte-order mark and CRLF line ends from one', () => {
    expect(parseBlocks('\uFEFF\r\nTekst.\r\n', [2])).toEqual<MarkdownBlock[]>([{ kind: 'paragraph', text: 'Tekst.', line: 2 }])
  })
  it('gives parseManual exactly what it gave before the core was shared: no depth, no line', () => {
    const blocks = parseManual('## A\n\n### B\n\nTekst.\n\n- x')
    expect(blocks).toEqual<ManualBlock[]>([
      { kind: 'heading', level: 1, text: 'A' },
      { kind: 'heading', level: 2, text: 'B' },
      { kind: 'paragraph', text: 'Tekst.' },
      { kind: 'list', ordered: false, start: 1, items: [{ paragraphs: ['x'] }] },
    ])
    for (const b of blocks) expect(Object.keys(b)).not.toContain('line')
  })
})

describe('the manual in README.md', () => {
  const manual = extractManual(README)
  const blocks = parseManual(manual)

  it('is what the build puts in the bundle, and nothing of the technical part reaches it', () => {
    expect(manualFromPlugin).toBe(manual)
    expect(manualFromPlugin).not.toContain('## Arendajale')
    expect(manualFromPlugin).not.toContain('Summary in English')
    expect(manualFromPlugin).not.toContain('npm ')
  })

  it('parses into the title and the expected sections, in order', () => {
    const headings = blocks.filter((b) => b.kind === 'heading')
    expect(headings).toEqual([
      { kind: 'heading', level: 1, text: et.manual.title },
      ...[
        'Kuidas leida lähimad peatused',
        'Kuidas otsida peatust nime järgi',
        'Kuidas vaadata, millal buss tuleb',
        'Kuidas vaadata peatusi olulise koha juures',
        'Mida sõnad väljumiste juures tähendavad',
        'Kuidas lisada rakendus iPhone’i avakuvale',
        'Kuidas lisada rakendus Androidi telefoni avakuvale',
        'Kui midagi ei tööta',
        'Kasutamine ekraanilugejaga',
        'Sinu andmed',
      ].map((text) => ({ kind: 'heading', level: 2, text })),
    ])
    expect(blocks[0]).toEqual({ kind: 'heading', level: 1, text: et.manual.title })
  })

  it('uses only headings, paragraphs and lists, with every list item a single paragraph', () => {
    for (const b of blocks) {
      expect(['heading', 'paragraph', 'list']).toContain(b.kind)
      if (b.kind === 'list') for (const item of b.items) expect(item.paragraphs).toHaveLength(1)
      // Nothing that looks like markup the parser would have left as text.
      if (b.kind === 'paragraph') expect(b.text).not.toMatch(/^(#|>|```|\|)/)
    }
  })

  /**
   * Drift guard: every interface label and message the manual names must
   * still be, word for word, what the app shows. Each is taken from the
   * strings module, never retyped. Messages that continue after their first
   * sentence in the app are quoted by that first sentence.
   */
  describe('names the app\'s labels and messages exactly as the app has them', () => {
    const firstSentence = (s: string) => s.slice(0, s.indexOf('.') === -1 ? s.length : s.indexOf('.'))
    const row: DepartureRow = {
      key: 'k',
      mode: 'bus',
      line: '21',
      destination: 'Landi',
      stale: false,
      next: { kind: 'minutes', minutes: 3, scheduled: false },
      following: { kind: 'minutes', minutes: 17, scheduled: false },
    }
    const quoted: [where: string, text: string][] = [
      ['first-screen heading', et.nearby.title],
      ['location button before a location', et.nearby.showNearby],
      ['location button once located', et.nearby.updateLocation],
      ['search disclosure button', et.nearby.searchToggle],
      ['search field label', et.nearby.searchLabel],
      ['places disclosure button', et.nearby.placesToggle],
      ['place link example', et.places.bussijaam.name],
      ['place page identity sentence', et.place.identity(7, et.places.bussijaam.elative)],
      ['Refresh button', et.stop.refresh],
      ['Back link', et.back],
      ['stop list retry button', et.nearby.retryStops],
      ['landmark sentence', et.nearby.nearestStop('Hobujaama', { unit: 'metres', value: 60, approximate: false })],
      ['open announcement', et.stop.openedFirst(row)],
      ['departure row sentence', et.stop.rowSpoken(row)],
      ['location denied', firstSentence(et.nearby.locationDenied('browser'))],
      ['location unavailable', firstSentence(et.nearby.locationUnavailable)],
      ['location timeout', firstSentence(et.nearby.locationTimeout)],
      ['live departures unavailable', firstSentence(et.stop.unavailable)],
      ['offline', firstSentence(et.stop.offline)],
      ['stale', firstSentence(et.stop.statusStale('17:43'))],
      ['idle pause', firstSentence(et.stop.paused)],
      ['no departures', firstSentence(et.stop.noDepartures)],
      ['stop list failed', firstSentence(et.nearby.stopsLoadFailed)],
    ]
    for (const [where, text] of quoted) {
      it(`${where}: „${text}“`, () => {
        expect(manual).toContain(`„${text}“`)
      })
    }

    it('names the places in the order of the places list, each as the app names it', () => {
      const names = PLACES.map((p) => et.places[p.slug].name)
      const sentence = `Loendis on ${names.slice(0, -1).join(', ')} ja ${names[names.length - 1]}.`
      expect(manual).toContain(sentence)
    })

    it('states the nearby list\'s rule with the numbers the app uses', () => {
      expect(NEARBY_ALL_WITHIN_METRES).toBe(300)
      expect(DEFAULT_NEARBY_LIMIT).toBe(8) // „kaheksa“ in the manual
      expect(manual).toContain(
        `Rakendus näitab kõiki peatusi, mis on sinust kuni ${NEARBY_ALL_WITHIN_METRES} meetri kaugusel. Kui neid on vähem kui kaheksa, näitab rakendus kaheksat lähimat peatust.`,
      )
      expect(manual).toContain(`Rakendus näitab peatusi, mis on sinust kuni ${DEFAULT_RADIUS_METRES} meetri kaugusel.`)
    })

    it('points to the places section by its real heading', () => {
      expect(manual).toContain('Vaata „Kuidas vaadata peatusi olulise koha juures“.')
      expect(manual).toContain('### Kuidas vaadata peatusi olulise koha juures')
    })

    it('describes the place page announcement the way the app makes it', () => {
      // „väljumised on laaditud ja mitu peatust lehel on“
      expect(et.place.opened(7)).toBe('Väljumised laaditud, 7 peatust.')
      expect(manual).toContain('ütleb ekraanilugeja, et väljumised on laaditud ja mitu peatust lehel on.')
    })

    it('describes what "Uuenda" announces on each page the way the app says it', () => {
      // On a stop page: the next departure again, then „Uuendatud.“
      expect(et.stop.refreshedFirst(row)).toBe(`${et.stop.openedFirst(row)} Uuendatud.`)
      // On a place page: „väljumised on uuendatud ja mitu peatust lehel on“
      expect(et.place.refreshed(7)).toBe('Väljumised uuendatud, 7 peatust.')
      expect(manual).toContain(
        `- Kui valid nupu „${et.stop.refresh}“, ütleb ekraanilugeja peatuse lehel järgmise väljumise uuesti. Koha lehel ütleb ta, et väljumised on uuendatud ja mitu peatust lehel on.`,
      )
    })

    it('says where „Tagasi“ goes', () => {
      expect(manual).toContain(`Tagasi saad lingiga „${et.back}“. See viib sinna, kust sa peatuse avasid.`)
    })

    it('the stop link example is built the way the app builds a stop link', () => {
      const example = [
        'Hobujaama',
        et.stopLink.directions(['Kopli', 'Tondi']),
        et.stopLink.distance({ unit: 'metres', value: 240, approximate: false }),
        et.stopLink.lines([{ mode: 'tram', lines: ['T1', 'T2', 'T3'] }], false),
      ].join(et.stopLink.separator)
      expect(manual).toContain(`„${example}“`)
    })

    it('the words explained in the manual are the app\'s words', () => {
      const stale: DepartureRow = { ...row, stale: true, next: { kind: 'clock', hhmm: '17:43', scheduled: false } }
      expect(et.stop.rowSpoken({ ...row, next: { kind: 'now', scheduled: false } })).toContain(', kohe,')
      expect(et.stop.rowSpoken({ ...row, next: { kind: 'clock', hhmm: '18:40', scheduled: false } })).toContain('kell 18:40')
      expect(et.stop.rowSpoken({ ...row, next: { kind: 'minutes', minutes: 3, scheduled: true } })).toContain('graafiku järgi')
      expect(et.stop.rowSpoken({ ...row, following: null })).toContain('hilisemat väljumist pole teada')
      expect(et.stop.statusLive(0)).toMatch(/^Reaalajas\./)
      expect(et.stop.rowSpoken(stale)).toMatch(/^Aegunud\. .*plaani järgi kell 17:43/)
      expect(et.stopLink.distance({ unit: 'metres', value: 200, approximate: true })).toMatch(/^umbes /)
      expect(et.stopLink.lines([{ mode: 'bus', lines: ['5'] }], true)).toMatch(/ ja veel$/)
      expect(et.stopLink.directions(['Kopli'], true)).toMatch(/ ja teised$/)
      for (const word of [
        '„kohe“',
        '„3 minuti pärast“',
        '„kell 18:40“',
        '„graafiku järgi“',
        '„hilisemat väljumist pole teada“',
        '„Reaalajas“',
        '„Aegunud“',
        '„plaani järgi kell 17:43“',
        '„umbes“',
        '„ja veel“',
        '„ja teised“',
      ]) {
        expect(manual).toContain(word)
      }
    })
  })
})

describe('splitInline', () => {
  it('turns [text](https address) into a link and keeps the text around it', () => {
    expect(splitInline('Vaata [Apple’i juhendit](https://support.apple.com/guide/x/ios). Aitäh.')).toEqual([
      { text: 'Vaata ' },
      { text: 'Apple’i juhendit', href: 'https://support.apple.com/guide/x/ios' },
      { text: '. Aitäh.' },
    ])
  })
  it('keeps query strings and percent escapes in the address', () => {
    const href = 'https://support.google.com/chrome/answer/9658361?hl=et&co=GENIE.Platform%3DAndroid'
    expect(splitInline(`[Juhend](${href})`)).toEqual([{ text: 'Juhend', href }])
  })
  it('returns plain text unchanged when there is no link', () => {
    expect(splitInline('Vali nupp „Uuenda“.')).toEqual([{ text: 'Vali nupp „Uuenda“.' }])
    expect(splitInline('')).toEqual([])
  })
  it('never makes a link from anything but an https address', () => {
    for (const text of [
      '[x](http://example.com)',
      '[x](javascript:alert(1))',
      '[x](data:text/html,hi)',
      '[x](/stop/1)',
      '[x](https://exa mple.com)',
      '[x] (https://example.com)',
    ]) {
      expect(splitInline(text).some((part) => part.href !== undefined), text).toBe(false)
    }
  })
  it('the manual links only to Apple and Google help, by https', () => {
    const manual = extractManual(readFileSync(new URL('../../README.md', import.meta.url), 'utf8'))
    const links = parseManual(manual).flatMap((block) =>
      block.kind === 'paragraph'
        ? splitInline(block.text)
        : block.kind === 'list'
          ? block.items.flatMap((item) => item.paragraphs.flatMap(splitInline))
          : [],
    )
    const hrefs = links.flatMap((part) => (part.href ? [part.href] : []))
    expect(hrefs).toHaveLength(2)
    expect(hrefs.map((h) => new URL(h).hostname).sort()).toEqual(['support.apple.com', 'support.google.com'])
  })
})
