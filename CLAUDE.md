# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev            # Vite dev server on :5173
npm run build          # tsc -b && vite build → dist/ (also sw.js, 404.html, .nojekyll); BASE_PATH=/x/ for a sub-path
npm run preview        # serve dist/ on :4173
npm run typecheck      # tsc -b (app, scripts, e2e)
npm run lint           # oxlint
npm test               # vitest run (unit tests: src/**/*.test.ts, scripts/**/*.test.ts)
npx vitest run src/lib/time.test.ts        # one unit test file
npm run test:e2e       # playwright test (builds, serves on :4183, never reuses a server; needs `npx playwright install chromium` once)
npx playwright test e2e/search.spec.ts     # one browser test file
npm run test:e2e:pages # sub-path smoke suite: builds BASE_PATH=/tallinna-valjumised/ into dist-pages/, serves it on :4193 like GitHub Pages
npm run stops:update   # download GTFS, regenerate public/stops.json (commit the result)
npm run icons:generate # redraw the app icon set in public/icons (scripts/make-icons.ts, no image dependency)
```

Node 22.18+ is required (`engines` in package.json, `.nvmrc`): `scripts/*.ts` run directly under Node's type stripping, so they must
use only erasable TypeScript syntax (no enums, no parameter properties) and import with `.ts`
extensions. `tsconfig.app.json` covers `src/`, `tsconfig.node.json` covers `vite.config.ts`,
`playwright.config.ts`, `scripts/` and `e2e/` (the latter two use `nodenext` resolution, so
relative imports there need explicit extensions).

Unit tests that read fixture files need `// @vitest-environment node` at the top; the default
environment is jsdom. Playwright runs with `serviceWorkers: 'block'` so `page.route` mocks of
the live endpoint are honoured; `e2e/helpers.ts` builds realistic SIRI bodies for the current
Tallinn service-day time. A routed request still answers while `context.setOffline(true)` is on, so
an offline test needs a mock that aborts (see `e2e/failure.spec.ts`). Vite's preview answers 404 for
an undecodable path, so `e2e/regressions.spec.ts` serves the shell for it itself.

## Layout

- `src/adapters/siri.ts` is the only file that knows the live feed format; fixtures live beside it.
  One request can ask about several stops (`stopid=1261,1262,1264`): the answer is the header once
  and a `stop,<id>` section per stop that has something due, in any order. A stop with nothing due
  gets no section, exactly like an id the feed does not know (measured on 14 December 2026: eight
  Balti jaam ids, sections for three; fixture `multi-quiet-8.txt`), and asked alone it gets the
  header line alone. So a stop left out of the answer has nothing due, and the header alone means
  every stop asked for is quiet. `parseSiriSections` reads that shape (unasked and repeated sections
  ignored), `stopResponse` gives one stop's part with a left-out stop as an empty answer, and
  `parseSiriResponse` is the one-id case. **The feed answers at most 15 ids**: with 16 it sends the
  header alone too, HTTP 200, no error, which would read as "every stop quiet"; `departuresRequestUrl`
  (pure) refuses more than `MAX_STOPS_PER_REQUEST` (15) distinct ids, and that guard is what keeps the
  refusal from being read that way. HTML, a wrong header and an oversized body still fail. Real
  answers for 8, 8 with five quiet stops, 15 and 16 ids are fixtures (`multi-*.txt`).
- `src/lib/` holds pure logic (time, geo, distance rounding, departures grouping, search, stops asset
  parsing). `departureRows` in `src/lib/departures.ts` decides the live or stale form of each row
  (stale rows carry clock times, never minutes); `src/i18n/et.ts` turns rows, distances and line
  groups into words. Component tests (`*.test.tsx`, jsdom) call `cleanup` themselves; with fake timers,
  React renders at the end of each `act`, so an announcement needs one more short advance to appear.
- `src/hooks/useDepartures.ts` does the visibility-aware polling with one self-rescheduling timer;
  every timing decision (interval, staleness threshold, back-off, Retry-After, spread, idle pause)
  is a pure function in `src/lib/polling.ts`. The body is `useLivePolling(key, source)`, generic
  over the answer: a `LiveSource` gives the one request (`fetch`) and the rate an answer sets
  (`intervalFor`, called with undefined for the rate before the first answer). `useDepartures`
  (one stop, `intervalForResponse`) and `usePlaceDepartures` (all of a place's live ids in one
  request, `intervalForPlaceResponse`: never under `PLACE_MIN_INTERVAL_MS`, 30 s) are thin
  wrappers. A successful poll outcome carries the interval it sets (`{ kind: 'ok', intervalMs }`).
  `src/hooks/useLiveStatus.ts` holds what the stop page and the place page share on top of it: the
  live, stale, unavailable states, the status text, the announcement rules and the Refresh handler;
  each page passes only its open and Refresh sentence. The hook takes an injectable `random` for
  the spread; tests pass `() => 0.5` (or spy on `Math.random`) so times are exact. It is mounted
  keyed by stop id (or by a place's stop ids) in `App.tsx`, so a change remounts it rather than
  resetting state in an effect.
  `fetchDepartures` throws `SiriHttpError` (status, raw Retry-After, `throttled` for 429 and 403).
  The idle limit is 15 minutes with a fine primary pointer and 60 with a coarse one (the Pixel 7
  profile is coarse); `primaryPointer(page, 'fine' | 'coarse')` in `e2e/helpers.ts` pins it. Playwright
  tests that run the clock past the limit must move the mouse now and then, or the stop page pauses.
  The browser tests run in Chromium only (note at the top of `e2e/helpers.ts`); `focusBody` plus
  `dispatchEvent('click')` imitates WebKit, which does not focus a button on click or tap.
- `src/i18n/et.ts` holds every UI string; views import `t` from `src/i18n`.
- `src/app/router.ts` is a four-route History API router (home, `/stop/<id>`, `/place/<slug>`,
  `/juhend`); no routing library. Paths are built with `homePath()`/`stopPath()`/`placePath()`/`manualPath()` so the app works under a sub-path: `BASE_PATH=/repo/ npm run build` sets
  Vite's `base` (which also rewrites the root-relative icon links in `index.html`), the manifest
  `start_url`/`scope` and the SW fallback; `vite.config.ts` throws unless BASE_PATH starts and ends
  with `/`. Manifest icon `src` values stay relative (`icons/icon-192.png`): the PWA plugin finds them
  in `public/` by that path to precache them, and a prefixed absolute path silently dropped them.
  `build.target` in `vite.config.ts` sets the supported browsers (iOS 16.4 and up); the README states the same.
- Deployment is GitHub Pages, at
  `https://jakobrosin.github.io/tallinna-valjumised/`. `.github/workflows/ci.yml` runs the checks
  (typecheck, lint, unit, `test:e2e`, `test:e2e:pages`) on every push to main and every pull request;
  its `deploy` job runs only on a push to main in this repository (not a fork) after the checks pass,
  builds with `BASE_PATH` from the repository variable `PAGES_BASE_PATH` or `/<repo name>/` (a custom
  domain means setting it to `/`), and publishes with `actions/configure-pages`,
  `actions/upload-pages-artifact` (`include-hidden-files` keeps `.nojekyll`) and `actions/deploy-pages`.
  **A merge to main publishes, so changes reach main only through pull requests; never push to main
  directly.** Pages has no rewrites and no response headers: `staticHostFilesPlugin` in `vite.config.ts`
  writes `404.html` (a copy of `index.html`, so a cold `/stop/<id>` or `/juhend` starts the app with
  HTTP 404) and an empty `.nojekyll` into whatever `outDir` the build uses, and `globIgnores` keeps
  `404.html` out of the precache. The CSP exists only as the meta tag and `<meta name="referrer">`
  replaces the old Referrer-Policy header; `frame-ancestors`, nosniff, Permissions-Policy, a CSP on
  `sw.js` itself and `no-cache` on `sw.js`/`stops.json` are lost (README, „Paigaldamine“).
  `e2e/page-meta.spec.ts` pins the meta tags against `EXPECTED_CSP` in `e2e/helpers.ts`; change both
  when the policy changes.
- The sub-path smoke suite (`playwright.pages.config.ts`, specs `e2e/pages/*.pages.ts`, which the main
  config never matches) builds into `dist-pages/` (git-ignored) and serves it with
  `e2e/pages/server.ts`, which imitates Pages: files 200, everything else under the prefix `404.html`
  with 404, the bare prefix 301, outside the prefix a bare 404, `max-age=600` on all. Prefix, port and
  directory are in `e2e/pages/site.ts`. An automatic fixture (`e2e/pages/fixtures.ts`) fails any test
  in which a page or the worker requests this origin outside the prefix. Never build a sub-path
  variant into `dist/`: the device preview on 4173 serves it.
- `src/lib/lines.ts` is the one place that names a line for people: the city's own name, trimmed and
  otherwise unchanged, so trams are `T1` to `T6` and are shown and spoken as "tramm T4" (without
  the T a tram would share its name with a bus). Tallinn's names are unique across modes (buses plain
  numbers including 1 to 6, trolleybuses 72 and 81 to 85, trams with the T). Both `scripts/gtfs.ts` and
  `src/adapters/siri.ts` import it so the stop list and departures agree. `compareLineNames` in
  `src/lib/lineGroups.ts` sorts plain numbers first, then prefixed names by prefix and number (`T2` before `T10`).
- `src/hooks/useAnnouncer.ts` owns the view's single polite status region: clear, set after 150 ms,
  clear again after 10 s, timers cancelled on every call. Views never set the status text directly.
  The "Proovi uuesti" button after a failed stop list (`RetryStopsButton`, on the stop placeholder
  and on a place page) has its own region for its outcome.
- `src/hooks/useStops.ts` loads the stop list, exposes `retry()` for the "Proovi uuesti" button (the
  state stays failed while a retry runs, so the focused button stays) and `needsLines`, the ids from
  `stopsSharingNameAndDirections` in `src/lib/sameName.ts`, worked out once per loaded list: those
  stop pages add their lines to the identity line.
- The build date reaches the bundle through `define: { __BUILD_DATE__ }` in `vite.config.ts`
  (`src/lib/tallinnDate.ts`, Europe/Tallinn); `src/lib/buildDate.ts` parses it and `AppFooter` shows
  "Versioon 12. detsember 2026". No inline script, no reload.
- `src/hooks/useOnline.ts` does not trust the browser's offline flag alone: it re-reads it on every
  return to the page, `useDepartures` reports each success (`onSuccess`) as proof of being online,
  and `offlineSettled` turns true only after `OFFLINE_ANNOUNCE_AFTER_MS` (5 s) offline; the stop page
  announces going offline only then. Its announcement effect returns early while `resuming` and
  leaves its refs untouched, so it compares against the state from before the lock.
- The router marks a stop or place entry pushed from home with `history.state.fromHome`, and one pushed from a
  place page's stop heading with `history.state.fromPlace` (the slug); Back goes `history.back()`
  only for such an entry, otherwise it replaces with home. `App.tsx` remembers the first screen's
  last activated link (`lastActivatedHome`: a stop in the nearby or search list, or a place) and,
  separately, the place page's activated stop (`lastActivatedPlaceStop`, cleared when a place is
  opened anew). Returning home focuses that stop or place link; returning to a place page focuses the
  activated stop heading link (`a[data-list="place"]`), or its h1 when that stop is gone. A remembered
  link is used only when the page shown before the navigation is the one that link opened
  (`shownRoute`: that stop, or that place), so Forward from the first screen to a place lands on the
  place's h1, not on a stop heading activated on an earlier visit, while Back after Forward still
  returns to the link each time. The manual entry pushed by
  the footer link carries `history.state.fromApp`, with the same rule for its Back. Focus moves once per
  navigation (`navigationSeq`), never again when the stop list arrives; leaving the manual (Back, or
  Back after Forward) returns focus to the footer link `a[data-manual-link]`.
- The user manual has one source: README.md between the lines
  `<!-- kasutusjuhend:algus -->` and `<!-- kasutusjuhend:lõpp -->`. The `kasutusjuhend` plugin in
  `vite.config.ts` cuts that part out at build time with `extractManual` (`src/lib/manual.ts`) and
  serves it as the string module `virtual:kasutusjuhend` (typed in `src/build-env.d.ts`), so the
  contributor part never reaches the bundle; missing, repeated, inline or reversed markers throw and
  fail the build, the dev server and the unit tests. `parseManual` reads only `##` (the title, taken
  from `t.manual.title` instead), `###` (rendered as h2), paragraphs, `-`/`1.` lists, indented item
  continuations and blank lines; everything else stays literal text. `ManualView` renders it with
  JSX text only, never `dangerouslySetInnerHTML`, and has no status region, timers or announcements.
  Opening it from a stop page unmounts the stop page (its polling stops); Back remounts it, which
  sends one request and makes the open announcement once. `src/lib/manual.test.ts` is the drift
  guard: every label and message the manual quotes is built from `src/i18n/et.ts` and must appear in
  the manual inside „ “ exactly. Change a label in both places, or the test fails.
- The changelog, „Muudatuste logi“ (release notes, „uuenduste märkmed“, are
  drawn from it, never kept separately), has one source: `CHANGELOG.md`, Estonian, Keep a Changelog
  2.0.0 with house rules: first line `# Muudatuste logi`, introductory paragraphs, one `## ` per
  release newest first, the heading a date written out (`## 12. detsember 2026`: no leading zero,
  month as a word from `src/i18n/months.ts`, a real date, no duplicates), no „Avaldamata“ section
  (every merge publishes); an optional one-paragraph summary; then `### ` sections only from
  „Lisatud“, „Muudetud“, „Iganenud“, „Eemaldatud“, „Parandatud“, „Turvalisus“, in that order, none
  empty, each followed by exactly one bulleted list and nothing else; no tables, emoji, images or raw
  HTML; links only `[text](https://…)` with text that names the target. `checkChangelog`
  (`src/lib/changelog.ts`, on the shared core `parseBlocks` of `src/lib/manual.ts`) returns every
  break with its line; the `muudatuste-logi` plugin in `vite.config.ts` runs it through
  `extractChangelog` (throws, failing the build, dev server and unit tests, also when the file is
  missing or has no release) and serves `virtual:muudatuste-logi` = `{ markdown, older }`, the
  newest `RELEASES_SHOWN` (10) releases without the title and introduction. `src/lib/changelog.test.ts`
  runs the check over the real file and breaks each convention once. Files that vite.config.ts
  imports (`changelog.ts`, `manual.ts`, `calendarDate.ts`, `months.ts`) import with `.ts` extensions
  and must not reach `__BUILD_DATE__` or et.ts. **A pull request that changes what a user notices adds
  its changelog line in the same pull request, under today's date** (create the heading at the top if
  it is missing), written as what changed for the person, in the app's own words. Check each entry
  against what the app does, like the manual. An entry that came through a pull request or answers an issue ends with a link to it, written `([PR 12](https://github.com/jakobrosin/tallinna-valjumised/pull/12))`; a larger pull request also credits the person responsible by name after the link. Only outside contributors are credited, never the maintainer or an AI assistant.
- `ManualView` shows, directly after its h1, the always-visible link "Liigu muudatuste logi juurde"
  (`href="#muudatuste-logi"`, 44 px); a plain activation is `preventDefault`ed and focuses the h2
  "Muudatuste logi" (tabindex −1) and scrolls it into view, so the address and history never change
  (a hash entry is what made the old skip link's first Back do nothing). After the manual: h2
  "Muudatuste logi", each release an h3 date, its summary, its sections as h4 with their lists, and
  when the file has more than ten releases a paragraph linking `CHANGELOG_URL` on GitHub (the
  repository address lives only in `src/lib/changelog.ts`).
- The footer (`AppFooter`) is the link "Kasutusjuhend" (44 px tall) and then "Tallinna väljumised.
  Versioon …"; on the manual page the link is left out, not shown as text.
- `src/index.css` tokens: colour roles
  `--bg` (tinted page, #f4f6fa / #0f1115), `--panel` (lists, the empty-state panel, the field's fill),
  `--panel-hover` (replaced `--surface`), `--fg`, `--muted`, `--accent`, `--accent-fg`, `--border`,
  `--control-border`, `--focus`, `--focus-inner` (= dark `--bg`), `--error`; four text sizes
  `--text-small` 0.875rem, `--text-body` 1.0625rem, `--text-large` and `--text-display` (capped
  against the body with `min()`), weights 400 and 700 only, line heights `--leading-*`, spacing
  `--space-1` to `--space-8` (rem) and `--inset` (16px, does not grow with text), `--radius` 8px,
  `--radius-box` 4px. The light `:root` block holds every token; the dark block overrides colours.
  `src/theme.test.ts` fails on any hex, `rgb()` or named colour outside those two blocks, on any
  margin, padding or gap that is not a space token, `--inset`, 0, `auto` or a space token plus
  `env(safe-area-inset-*)`, on any font size that is not a text token, and on any weight that is
  not a weight token; exceptions are listed in the test with a reason. The `theme-color` metas, the
  manifest `theme_color` and `background_color` equal the light/dark `--bg`; the same test checks
  that and every text and boundary contrast pair, so add new text or control tokens to its pair lists.
  `--border` is for decorative hairlines only; control edges use `--control-border`. Lists are
  panels with no overflow hidden, so focus rings are never clipped. The first screen's decorative
  mark is `.main:has(> .location-section)::before`, a 40px background of `/icons/icon.svg` (Vite
  prefixes the URL with `base`; no `data:` URI, the CSP has none); `.back-link::before` is a CSS
  triangle. Neither has text, so neither enters the accessibility tree.
- The departure row (`DepartureList.tsx`): the aria-hidden `.departure-visual` holds,
  in this order, `.departure-number` (the line box), `.departure-mode`, `.departure-line` (the
  destination and, while live, `.departure-next`), then while live `.departure-after`, or while
  stale one `.departure-times` span holding the stale sentence as prose. `t.stop.rowVisibleTimes`
  returns `nextParts` and `afterParts` (`graafiku järgi` / `kell` / figure / `min`), which joined
  with spaces are exactly the old visible text (`src/i18n/et.test.ts`); `.time-figure` (number and
  unit) is the only `nowrap` besides the line box. Each `li.departure` is a size container
  (`container: departure / inline-size`); at `@container departure (min-width: 18.0625rem)`, 17 times
  the body size, the block is a grid (wide form), otherwise a wrapping flex row (stacked form). The
  threshold is written in rem so it follows the iOS text size whatever an engine resolves `em`
  against in a container query; `src/theme.test.ts` keeps it equal to 17 x the body token.
  Wide form, content-aware so it holds in any font: grid columns box, mode (auto), `minmax(0, 1fr)`,
  areas `'box line line'` over `'. mode after'`. `.departure-line` is a wrapping flex row; the
  destination is `flex: 1 1 0` with the automatic minimum, `max-width: 100%` and
  `overflow-wrap: break-word` (not the page's inherited `anywhere`, whose min-content is one letter),
  so it is never narrower than its longest word unless that word is wider than the line; the next
  time is `flex: none; margin-inline-start: auto`, so when the word and the time do not fit side by
  side the time wraps under the destination at the row's end. The following departure is at most
  about 60 percent of the second line (via `cqi`). "graafiku järgi" is absolutely positioned above
  the next time (padding reserves the room), so it adds no width; `.row-sentence` has `z-index: 1` to
  stay above it for touch. In the stacked form the following departure is always on its own line.
  `e2e/visual.spec.ts` runs the long-destination cases in the default font, a wide font (Verdana or
  DejaVu Sans) and the wide font with letter spacing, because Linux and Android fonts are wider than
  Apple's; the rule asserted is per word. Never `display: contents` on lists, items or headings (the
  test forbids it everywhere). The overlay `.row-sentence` must keep covering the whole `li`.
- Icons: `scripts/make-icons.ts` draws `public/icons/icon.svg` (master, browser
  icon, the mark; it hides its timetable bars at 32px or smaller with a media query of its own),
  `icon-32.png`, `apple-touch-icon.png` (180), `icon-192.png` and `icon-512.png` (purpose `any`) and
  `icon-maskable-512.png` (purpose `maskable`, art at 90 percent). All PNGs are opaque.
  `src/icons.test.ts` decodes them and checks sizes, opacity, the maskable safe zone and that
  `index.html` links exactly the SVG, the 32px PNG and the touch icon. No `favicon.ico` at the root.
- `e2e/a11y-tree.spec.ts` is the accessibility-tree guard of the visual pass: ARIA snapshots (text)
  of `main` and the footer in eighteen primary states, compared with
  `e2e/__snapshots__/a11y-tree.spec.ts/*-aria.yml` (recorded from commit db253e9, before the pass; the five home
  states and the manual were re-recorded on 13 December 2026 for the heading change; the six place
  page states, on the D-terminal, were recorded on 14 December 2026 when the page was added; the
  five home states and the manual were re-recorded and the home state with the places list open
  added on 14 December 2026 for "Olulised kohad"; the located home state and the manual were re-recorded the
  same day when the nearby list began listing every stop within 300 m, twelve instead of eight; the
  place page's live, stale and paused states, the unknown place and the manual were re-recorded the
  same day when the place page's lists lost their accessible names).
  `snapshotPathTemplate` in `playwright.config.ts` drops the platform suffix so Mac-recorded
  baselines are compared as they are on Linux CI. The stop list is frozen
  (`e2e/fixtures/stops-tree.json`), clock times and the build date are normalised, and the
  changelog's releases are cut after its heading. A deliberate label or manual-text change is
  recorded with `npx playwright test e2e/a11y-tree.spec.ts --update-snapshots` and reviewed.
  Never add pixel screenshot baselines. `e2e/visual.spec.ts` holds the measurable rules of the
  visual design (sizes and weights, equal right edges, tabular digits, row height, 44px targets,
  no sideways scroll, nothing truncated, stacking, line length, heading spacing, the mark).
  `MIXED_DEPARTURES` and `predicted: false` (schedule-only) are in `e2e/helpers.ts`. The focus ring is two bands
  (`:focus-visible`: a `box-shadow` in `--focus-inner` around the element, then the `outline` in `--focus`);
  the test requires 9 to 1 between the bands and that one band reaches 3 to 1 against every colour token, so
  never give the ring one colour or drop the outline (forced-colours mode keeps only the outline).
- `scripts/update-stops.ts` → `public/stops.json` (schema 4: compact
  `[id, code, name, lat, lon, lines, directions, moreLines, moreDirections, liveId]` rows, where `lines`
  is up to 6 `[name, mode]` pairs such as `["T4", "tram"]`, most trips first, `directions` up to 3
  headsigns, the two booleans say a list was cut (a cut line list ends with "ja veel", cut directions with "ja teised" in the UI), and
  `liveId` is the live feed's id from stops.txt's `thoreb_id`, falling back to `stop_id` when blank,
  absent or not a number; `schemaVersion` is checked by `src/lib/stops.ts`, which exposes
  `Stop.liveId`, `Stop.lines: { name, mode }[]`, `Stop.moreLines` and `Stop.moreDirections`).
  `Stop.id` (the GTFS stop_id) is the stop's identity and address (`/stop/<id>`); `Stop.liveId` is used
  only to ask the live feed, and differs from `id` for about 200 stops (Lennujaam: 138215 and 708).
  Lines, modes and directions come from routes, trips and stop_times at build time, counting only calls
  where one can board: a trip's final stop (highest stop_sequence) and `pickup_type` 1 are skipped. Mode codes match the live feed (`tram`, `trol`, `bus`, `train`,
  else `other`); `modeFromRouteType` in `src/lib/lines.ts` maps GTFS `route_type` to them, and
  `src/lib/lineGroups.ts` groups a stop's lines by mode in natural order for the stop link.
  `src/lib/stops-asset.test.ts` checks the committed asset. `scripts/zip.ts` is a minimal ZIP reader.
  Bump the schema version in both `scripts/gtfs.ts` and `src/lib/stops.ts` when the row shape changes.
- The production CSP is injected by a build-only plugin in `vite.config.ts`; the live endpoint is
  `NetworkOnly` in the service worker, the shell and `stops.json` are precached. The worker is
  registered from `src/app/serviceWorker.ts` through `virtual:pwa-register` (`injectRegister: false`,
  so nothing is injected into `index.html`), which also calls `registration.update()` on becoming
  visible at most once an hour. Its no-op `onNeedReload` is deliberate: in autoUpdate mode the
  module would otherwise reload the page on every update, and the app never reloads under the person (a
  new version is used from the next launch).
  Keep `workbox.skipWaiting`/`clientsClaim` explicit, or a new worker would never activate. The CSP
  has no `data:` source; nothing in the build uses one.

README.md is in Estonian: `# Tallinna väljumised` and a short intro, the user
manual between the markers above (plain Estonian for ordinary readers; leave its wording alone unless the
task is to change it), `## Arendajale` with the contributor documentation (requirements, commands, layout, data
sources, the feed-load rules, the changelog conventions, accessibility as built and what is
unverified on devices, testing, deployment, known limitations), and `## Summary in English` at the very end. It says what the app does and
never mentions private documents, plans or who decided what. Use Estonian conventions there: „ “ quotes,
sentence-case headings without a full stop, dates like "12. detsember 2026", no em dashes. Keep it
current when data sources, the SIRI ambiguity, deployment, limitations or the UI's behaviour change.

Pull request titles and descriptions are written in Estonian, for the same
reason as the README: contributors are mostly Estonians. Same conventions as the README („ “ quotes,
dates like "13. detsember 2026", no em dashes), and the word is "PR", never „tõmbetaotlus“. A squash
merge takes the pull request's title as the commit title on main. Pull requests 1 to 4 were opened in
English; 4 was rewritten, 1 to 3 are left as they were.

Everything published with the project (commit messages, pull requests, issues, the changelog, the
README and manual, code comments, test names) says what the thing does and why that matters to its
reader. It never records who said, decided or approved something, when a rule was agreed, or which
private document or plan it came from.

## Architecture

Two task views, navigated with browser history and a Back button (no bottom nav bar), the place
page at `/place/<slug>`, and the user manual at `/juhend`, linked from the footer of every page:

1. **Nearby stops** — the h1 "Lähimad peatused" first (no skip link, no banner: the app name is in the footer, "Tallinna väljumised. Versioon 12. detsember 2026"), then once located the landmark sentence "Lähim peatus Hobujaama, 60 meetrit." (nearest stop, plain text, never announced; `src/lib/landmark.ts`), the location button "Näita minule lähimaid peatuseid" with no explanation paragraph before it, the search disclosure "Otsi peatust" (field "Peatuse nimi" inside), the places disclosure "Olulised kohad" (the eight places as links inside), then, in `section.nearby-section`, every stop within 300 m of the position, nearest first, or when that is fewer than 8, the nearest 8 within 1.5 km; no button and no other cap. The rule is `selectNearby`/`nearbyStops` in `src/lib/geo.ts` (`NEARBY_ALL_WITHIN_METRES` 300, `DEFAULT_NEARBY_LIMIT` 8, `DEFAULT_RADIUS_METRES` 1500; a distance exactly at a limit counts as within), measured in metres before rounding. The candidates are every stop in the list, boarding or not. The count announcement, the focus move to the nearest stop, the landmark sentence and "Uuenda asukohta" all follow the list (twelve stops at Vabaduse väljak, 28 beside Hobujaama). Search keeps its own limit. The list has no heading of its own (one would repeat the h1); it is named by the h1 through `aria-labelledby`, says "Laen lähimaid peatuseid." while the stop list is on its way, and the first screen has no h2 unless search results are shown. There is no approximate-location paragraph before the list either: an approximate position shows only as "umbes" before every distance (100 m rounding), in the landmark sentence, and at the end of the count announcement ("Asukoht on ligikaudne.").
2. **Stop details** — stop name as the h1, live/updated status + Refresh button, departures grouped by (mode, line, destination), sorted by first expected arrival, each showing next and following arrival.
3. **Place page** (`/place/<slug>`, `src/views/PlaceView.tsx`) — the live departures of every stop
   around a named place, as if standing there. It is reached from the first screen's "Olulised
   kohad" or by its address, works cold and offline like a stop address, and its slugs never change
   once published.
   Back, the h1 the place's name (title "Tallinna bussijaam – Tallinna väljumised"), one paragraph
   with the identity and the stop page's status ("7 peatust, kaugused bussijaamast, mitte sinu
   asukohast. Reaalajas. Uuendatud just praegu.", "1 peatus, kaugus …" with one stop), "Uuenda",
   the `StatusEcho`, then per stop, nearest first, an h2 whose whole text is a link to the stop page
   (the first screen's stop link text, built by `stopLinkText`, always with the lines) followed by
   that stop's rows in a list with no accessible name (the heading directly before it says which
   stop it is, and a name taken from it would be spoken twice), or "Lähiajal väljumisi ei ole."
   (also for a stop the answer left out) or "Viimati teada olnud väljumised on juba möödas."; the
   status region last in main. The stop
   headings appear as soon as the stop list is loaded, before any departures. Announced once when
   the first data arrives, "Väljumised laaditud, 7 peatust." (or "Lähiajal väljumisi ei ole." when
   no stop has anything due, including an answer with the header alone; the polling interval is then
   the place page's slow rate), and after "Uuenda" "Väljumised uuendatud, 7 peatust.";
   every other status text and rule is the stop page's. Stop list loading: the heading and "Laen
   väljumisi."; stop list failed: "Peatuste nimekirja ei õnnestunud laadida." and "Proovi uuesti";
   no boarding stop near: "Selle koha lähedal peatusi ei leitud." and no request. An unknown slug
   gets the h1 "Sellist kohta ei leitud. Vali koht loendist." and the places as links in a list
   with no name of its own (the h1 directly before it says the same), nothing announced, nothing
   requested. On the first screen the same list is named by its button "Olulised kohad". That list and the first screen's places
   disclosure are one component, `PlaceLinks` (`src/components/PlaceLinks.tsx`): every place in
   `PLACES` order, each link the place's name alone, `a[data-place]`. The places are `PLACES` in
   `src/lib/places.ts` (slug, point, radius: 300 m by default, the A-terminal 350, Eesti Pimedate
   Liit 250), their words in `t.places` keyed by slug. `stopsWithinPlace` takes every stop with a
   non-empty line list within the radius, nearest first, at the same shown distance by directions
   in Estonian order; `placeStops(place, stops, count)` cuts that to at most 15.
   `src/lib/places.test.ts` pins each place's stop ids, in order, against the committed
   `public/stops.json` and fails with the place and the difference when `npm run stops:update`
   changes them, when a place has no stops, or when it has more than 15 within its radius (then
   make its radius smaller). `src/lib/placeDepartures.ts` decides what goes under each heading and
   which open sentence applies.
4. **Kasutusjuhend** (`/juhend`) — Back, the h1 "Kasutusjuhend", the link "Liigu muudatuste logi juurde", the manual's sections as h2 with paragraphs and lists, then the changelog (h2 "Muudatuste logi", h3 release dates, h4 section names); title "Kasutusjuhend – Tallinna väljumised"; works cold and offline (the text is in the bundle; GitHub Pages' `404.html` and the Workbox navigate fallback serve the shell for it).

Layering requirements that are easy to violate:

- **Typed data-adapter layer.** All provider-specific parsing lives behind typed adapters with fixture-based tests. UI components never parse feed text.
- **Static stop data is produced at build time.** A script downloads `https://transport.tallinn.ee/data/gtfs.zip`, extracts and validates `stops.txt` (`stop_id`, `stop_code`, `stop_name`, `stop_lat`, `stop_lon`, plus the optional `thoreb_id` the live feed is keyed by), strips unneeded fields, writes a compact JSON asset with the retrieval time, and fails loudly on missing columns or an empty feed. The asset is committed or produced at deploy so the app works when the GTFS server is down. The client never unzips GTFS.
- **Live departures** come from `https://transport.tallinn.ee/siri-stop-departures.php?stopid={liveId}` (CSV-like, CORS-enabled, legacy, behind Cloudflare). The feed is keyed by the provider's id, GTFS `thoreb_id` (`Stop.liveId`), not by `stop_id`; asking with a `stop_id` that differs gets the header line alone. Fields: mode, line, expected seconds from service-day start, scheduled seconds, destination, seconds-until-expected at response time, provider status code. The parser must tolerate BOM/blank lines/trailing fields, validate the header and the echoed live id, reject HTML or oversized responses, skip malformed rows instead of failing, handle midnight crossing and values above 86,400, and use `Europe/Tallinn` for clock times. A header line with nothing after it is read as "no departures", not an error; it is what the feed sends for an id it does not know, and a known stop with nothing due may instead send its `stop` line with no rows. Arrivals are anchored to receipt time plus the feed's seconds-until value; expected − feed time is only the fallback when that field is missing or absurd, and nothing resolves a service day for display.
- **Do not use** `https://transport.tallinn.ee/gps.txt` in the MVP.
- **Nearest-stop calculation** runs in the browser (Haversine or equivalent) from a single geolocation request. Never render all Tallinn stops into the DOM.
- **UI text** lives in a separate resource layer. The MVP is Estonian-only, but the structure must allow adding English without restructuring code.

## Behavioural rules that shape the code

- Word order in every announcement and data sentence: the important information first, the framing words after it. "Buss 21 suunas Landi, väljub 3 minuti pärast", not "Esimesena buss 21 …"; "12 peatust leitud", not "Leidsin 12 peatust". A state word that changes how the rest must be read ("Aegunud.", "Reaalajas.") still leads. No ellipsis character in any string that can be spoken.
- Never trigger the geolocation permission prompt on page load; it follows the user activating "Näita minule lähimaid peatuseid" (there is no explanatory paragraph; the button says what it does). Location is processed locally and must never appear in logs, analytics, URLs or requests. Requests ask for high accuracy; the first press accepts a position up to 60 s old, "Uuenda asukohta" requires a fresh one; a reported accuracy worse than `APPROXIMATE_ACCURACY_METRES` (100) is approximate.
- After the first successful location, focus moves to the nearest stop link, but only if focus is still on the location button and the list has a stop; if the stop list arrives after the position, this happens when it arrives. The count is still announced. "Uuenda asukohta" and every failure keep focus on the button.
- When a stop page's first departures arrive (also after a failed or offline first load), it announces once "Buss 21 suunas Landi, väljub 3 minuti pärast." or "Lähiajal väljumisi ei ole."; "Reaalajas andmed on taas saadaval." is kept for a real loss and recovery. Refresh announces the same sentence followed by "Uuendatud."; a Refresh outcome stands in for the open announcement, never both. The stop page's one status region is the last element of main and visually hidden; `StatusEcho` shows the same text after the Refresh button, `aria-hidden`, reserving two lines and never shrinking, so the list never jumps back up and the element after Refresh in reading order is always the first departure.
- Focus moves that follow a press (the nearest stop link after the first location, the location button or the stop heading after "Proovi uuesti") use `usePressRecord`: the press is recorded, "focus on the pressed control or on the body" counts as not moved on, and any focus event elsewhere forgets the press. Never test `document.activeElement === button` for this; WebKit does not focus buttons on click.
- Search sits behind a disclosure: a `<button type="button">` "Otsi peatust" with `aria-expanded`/`aria-controls`, collapsed by default, after the location button and before the nearby section. Its open state lives in `App.tsx` beside the query, so it survives a visit to a stop. Opening moves focus into the field synchronously in the click (`flushSync`), so iOS can open the keyboard from that tap; closing keeps focus on the button, keeps the query and announces nothing. Escape (no modifier, not while composing) anywhere inside the open disclosure (field, result link, the expanded button) closes it the same way, with `preventDefault` so Chromium does not clear the search field; while collapsed Escape is left alone. While closed no search work, timer or announcement runs. The controlled region is always in the DOM (`hidden`, empty) so `aria-controls` names an element.
- The places disclosure: a `<button type="button">` "Olulised kohad" with `aria-expanded`/`aria-controls`, directly after "Otsi peatust", collapsed by default. Its open state lives in `App.tsx` beside the search state, for the visit. Opening leaves focus on the button (both opening and closing call `focus()` on it, because WebKit does not focus a button on click); the region, always in the DOM and `hidden` while closed, then holds `PlaceLinks`, a list named by the button (`aria-labelledby`) with the eight place links, each at least 44 px tall. Nothing is announced. Escape inside it closes it with focus on the button, under the same conditions as the search's Escape (no modifier, not while composing, not while collapsed). Both disclosures can be open at once, the search region first; each Escape closes only its own. A place opened from it is pushed with `history.state.fromHome`, so the place page's Back goes `history.back()` and focus returns to that place's link with the list still open. The first location still moves focus to the nearest stop link with either disclosure open.
- The location failure texts name both ways on: "Asukohta ei õnnestunud määrata. Proovi uuesti, otsi peatust või vali oluline koht.", "Asukoha määramine võttis liiga kaua aega. Proovi uuesti, otsi peatust või vali oluline koht.", "Asukoha kasutamine on keelatud. Otsi peatust, vali oluline koht või luba asukoht Safari seadetes." (or "seadme seadetes" in the Home Screen app, "brauseri seadetes" elsewhere), and with nothing within 1500 m "Sinu lähedal peatusi ei leitud. Otsi peatust või vali oluline koht." (also the count-0 announcement). A failed "Uuenda asukohta" still says "Asukohta ei õnnestunud uuendada. Lähimad peatused on eelmise asukoha järgi."
- Search results: the results heading (level two, tabindex −1) is the count and names the list; the count is announced automatically only from 3 characters of trimmed query; Enter or the Search key announces at any length, except that with the on-screen keyboard open the field is blurred and focus moves to that heading instead. The hint paragraph is removed, and is no longer the field's description, while the field has text.
- Live times are fetched only for the page that is open: a stop page asks for its stop, a place page asks for its stops, at most 15, in one request. Either way it is one request per refresh under the same polling rules, and a place page's polling interval is never shorter than 30 seconds (the back-off after a failure is the stop page's). Nothing is fetched for a list the person has not opened, such as the nearby list or search results.
- Polling, only while `document.visibilityState === 'visible'`: the interval is decided by the latest good response, 15 s while the next departure is at most 10 minutes away (and before the first response), 30 s up to 30 minutes, 60 s beyond that or when the stop has no departures, each wait spread by up to 10 percent either way. After failures wait 15, 30, 60, then 120 s, reset by the first success; after HTTP 429 or 403 wait the larger of `Retry-After` (15 s to 10 minutes, or 120 s without it) and the back-off step, a 429 or 403 counting as a failure, and while that wait runs send neither the quick retry nor the refresh on return. Immediate refresh on becoming visible, at most once per 5 s (`VISIBILITY_REFRESH_MIN_GAP_MS`), with one retry 1.5 s later if it fails, because iOS often drops the first request after unlock, but no retry when two or more attempts in a row had already failed. After 15 minutes (fine pointer) or 60 (coarse pointer, `idlePauseMs`) without a pointer, touch, key, wheel, scroll, focusin or click event on a visible page, automatic polling stops; the status line says "Uuendamine on peatatud. Uuendatud kell 17:43. Jätkamiseks vajuta Uuenda." and "Uuendamine on peatatud. Jätkamiseks vajuta Uuenda." is announced once; the next interaction, a return to the page or "Uuenda" resumes, silently except for Uuenda's own outcome or a failed fetch. "Uuenda" always sends one request whatever the wait, and its outcome resets or continues the back-off. Prevent overlapping requests (a manual press during a poll waits for that poll and announces its result) and cancel obsolete ones when the stop changes. On a place page the interval follows the soonest departure of all its stops and is never under 30 s (30 s up to 30 minutes and before the first response, 60 s beyond or with nothing due), so its data is stale after 90 or 180 s. Data is stale after three intervals of visible time without a successful response (45, 90 or 180 s); while resuming from the background or an idle pause the view announces nothing until that first refresh lands. A single failed poll is shown in the status text but is not a state change. Never keep counting down a stale prediction.
- Refreshes keep the existing list on screen (no spinner replacement), never move focus, scroll or reading position, and never put the departure list in a live region. Automatic refresh announces only material state changes and the open announcement above; a manual refresh announces one polite outcome. The status line changes at most once a minute and never shows seconds; clock times have no leading zero; sentence parts are separated by full stops, never symbols.
- No control is ever disabled to show it is busy (that drops keyboard focus). Ignore repeat presses and announce the outcome once. There is no skip link and `main` has no id or tabindex; nothing may rely on either.
- Arrival formatting: ≤60 s → "Now"; otherwise whole minutes rounded up; ≥60 min → local clock time; no prediction but a schedule → labelled "Scheduled"; only one departure → "No later departure shown"; drop departures more than 30 s in the past.
- Client-side navigation updates `document.title` and moves focus to the new h1; Back returns focus to the previously activated stop, or from the manual to the footer link that opened it.
- Native HTML semantics before ARIA. Every control has a visible text label. Meaning is never carried by colour, icons or badges alone. Respect `prefers-reduced-motion`; never animate list reordering.
- Render all transport-supplied text (stop names, destinations) as text, never as HTML.
- Enforce a restrictive CSP compatible with the two transport.tallinn.ee endpoints. Service worker: cache the app shell and stop asset with explicit versions; live responses are network-first and never served indefinitely from cache.

## Non-goals

Out of scope; discuss in an issue before adding any of them: journey planning, maps, tickets/accounts, push notifications, background location, saved location history, native App Store distribution, GPS-based prediction, favourites/recent stops, extra languages, configurable refresh interval.

## Acceptance bar

WCAG 2.2 AA (and EN 301 549). axe-core must report no serious or critical violations on all primary states, and the core scenarios must be verified manually on iPhone Safari with VoiceOver, at 200% zoom and large text, keyboard-only, light/dark, reduced motion, and across location allowed, denied, unavailable and approximate; online, slow, a transient endpoint failure and offline; no, one and several departures; and departures crossing midnight. Parser fixtures must cover valid, blank, malformed, partial, midnight-crossing and unexpectedly encoded responses.
