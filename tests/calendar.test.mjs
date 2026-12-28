import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

import {
  buildIcs,
  draftFingerprint,
  extractCalendarDrafts,
  foldIcsLine,
  normalizeCalendarDraft,
  zonedWallTimeToUtc,
} from '../src/calendar-draft.mjs'
import {
  createMacCalendarProvider,
  mapAuthStatus,
  resolveCalendarTarget,
  tagDuplicateCalendars,
} from '../desktop/calendar-mac.mjs'
import { createCalendarSession, createIcsSaveHandler } from '../desktop/calendar-tools.mjs'
import { mountCalendarPreview } from '../ui/calendar-preview.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const readJson = (rel) => JSON.parse(readFileSync(join(here, 'fixtures/calendar', rel), 'utf8'))
const scheduleHtml = readFileSync(join(here, '../tools/fixtures/schedule.html'), 'utf8')

const dstFixtures = readJson('dst-events.json')
const cnFixtures = readJson('chinese-and-overnight.json')
const relFixtures = readJson('relative-ambiguity.json')
const sameNameCals = readJson('same-name-calendars.json')

function createMockProvider({
  available = true,
  eventAuth = 'full-access',
  reminderAuth = 'full-access',
  calendars = sameNameCals,
  duplicates = [],
  grantOnRequest = true,
  delayMs = 0,
} = {}) {
  const calls = []
  const created = []
  let auth = { event: eventAuth, reminder: reminderAuth }
  const wait = async (signal) => {
    if (!delayMs) return
    await new Promise((resolve, reject) => {
      const t = setTimeout(resolve, delayMs)
      signal?.addEventListener('abort', () => {
        clearTimeout(t)
        reject(signal.reason || Error('aborted'))
      }, { once: true })
    })
  }
  return {
    available,
    calls,
    created,
    setAuth(next) {
      auth = { ...auth, ...next }
    },
    async authorizationStatus({ signal } = {}) {
      calls.push(['authorizationStatus'])
      await wait(signal)
      return { available, ...auth }
    },
    async requestAccess(kind, { signal } = {}) {
      calls.push(['requestAccess', kind])
      await wait(signal)
      if (grantOnRequest) {
        auth[kind] = 'full-access'
        return { granted: true, status: 'full-access', kind }
      }
      auth[kind] = 'denied'
      return { granted: false, status: 'denied', kind, error: 'User denied calendar access' }
    },
    async listCalendars(kind, { signal } = {}) {
      calls.push(['listCalendars', kind])
      await wait(signal)
      return tagDuplicateCalendars(calendars)
    },
    async findDuplicates(draft, { signal } = {}) {
      calls.push(['findDuplicates', draft.title, draft.calendarId])
      await wait(signal)
      return { checked: true, duplicates }
    },
    async createEntry(draft, { signal } = {}) {
      calls.push(['createEntry', draft.kind, draft.title, draft.calendarId])
      await wait(signal)
      const entry = {
        created: true,
        id: 'mock-' + (created.length + 1),
        kind: draft.kind,
        calendarId: draft.calendarId,
        calendarName: draft.calendarName,
        draft,
      }
      created.push(entry)
      return entry
    },
  }
}

test('extracts structured schedule.html sessions with duration, location, and relative weekday ambiguity', () => {
  const drafts = extractCalendarDrafts({
    html: scheduleHtml,
    pageUrl: 'https://studio.example.test/schedule',
    now: new Date('2026-05-11T08:00:00Z'), // Monday
    timeZone: 'America/New_York',
  })
  assert.equal(drafts.length, 2)
  assert.equal(drafts[0].title, 'Practical Color Theory · Morning session')
  assert.equal(drafts[0].startDate, '2026-05-14') // upcoming Thursday
  assert.equal(drafts[0].startTime, '09:30')
  assert.equal(drafts[0].endTime, '11:00') // 90-minute workshop
  assert.equal(drafts[0].location, 'Studio 2 · North wing')
  assert.ok(drafts[0].warnings.some((w) => w.code === 'relative-weekday-ambiguous'))

  assert.equal(drafts[1].title, 'Practical Color Theory · Evening session')
  assert.equal(drafts[1].startTime, '17:00')
  assert.equal(drafts[1].endTime, '18:30')
  assert.equal(drafts[1].location, 'Studio 1 · South wing')
})

test('structured calendar candidates retain their own time zones and durations when exported', async () => {
  const first = '<article><h2>First</h2><time>2026-12-29 09:30 America/New_York</time><p>30 minutes</p></article>'
  const second = '<article><h2>Second</h2><time>2026-12-29 17:00 Europe/Berlin</time><p>120 minutes</p></article>'
  const saved = []
  const session = createCalendarSession({
    platform: 'linux', provider: { available: false }, now: () => new Date('2026-12-20T12:00:00Z'), timeZone: 'UTC',
    saveFile: async (payload) => { saved.push(payload); return { canceled: false, filePath: 'fixture.ics' } },
  })
  const html = '<h1>Training schedule</h1>' + first + second
  const extracted = await session.request({ action: 'extract', html })
  assert.equal(extracted.drafts.length, 2)
  assert.deepEqual(extracted.drafts.map(d => [d.timeZone, d.startIso, d.endIso]), [
    ['America/New_York', '2026-12-29T14:30:00.000Z', '2026-12-29T15:00:00.000Z'],
    ['Europe/Berlin', '2026-12-29T16:00:00.000Z', '2026-12-29T18:00:00.000Z'],
  ])
  const chosen = await session.request({ action: 'update', activeIndex: 1 })
  const committed = await session.request({ action: 'commit', mode: 'ics', revision: chosen.revision, approved: true })
  assert.equal(committed.status, 'saved')
  assert.match(saved[0].content, /DTSTART:20261229T160000Z/)
  assert.match(saved[0].content, /DTEND:20261229T180000Z/)
  const reversed = await session.request({ action: 'extract', html: '<h1>Training schedule</h1>' + second + first })
  assert.deepEqual(reversed.drafts.map(d => [d.timeZone, d.startIso, d.endIso]),
    [...extracted.drafts].reverse().map(d => [d.timeZone, d.startIso, d.endIso]))
})

test('calendar articles inherit shared metadata rather than sibling values', () => {
  const now = new Date('2026-12-20T12:00:00Z')
  const first = '<article><h2>First</h2><time>2026-12-29 09:30 America/New_York</time><p>30 minutes</p></article>'
  const second = '<article><h2>Second</h2><time>17:00</time></article>'
  const read = header => extractCalendarDrafts({ html: '<h1>Training schedule</h1>' + header + first + second, now, timeZone: 'UTC' })
  const [a, b] = read('<p>2026-12-30 Europe/Paris · 90 minutes</p>')
  assert.deepEqual([a.timeZone, a.startIso, a.endIso], ['America/New_York', '2026-12-29T14:30:00.000Z', '2026-12-29T15:00:00.000Z'])
  assert.deepEqual([b.timeZone, b.startIso, b.endIso], ['Europe/Paris', '2026-12-30T16:00:00.000Z', '2026-12-30T17:30:00.000Z'])
  const [, withoutShared] = read('')
  assert.deepEqual([withoutShared.timeZone, withoutShared.startIso, withoutShared.endIso],
    ['UTC', '2026-12-20T17:00:00.000Z', '2026-12-20T18:00:00.000Z'])
  assert.ok(withoutShared.warnings.some(w => w.code === 'date-inferred-today'))
})

test('a shared relative calendar date resolves once in its own time zone', () => {
  const [a, b, c] = extractCalendarDrafts({
    html: '<header>Today America/New_York · 90 minutes</header>'
      + '<article><h2>A</h2><time>09:30 America/New_York</time></article>'
      + '<article><h2>B</h2><time>17:00 Europe/Berlin</time></article>'
      + '<article><h2>C</h2><time>Today 17:00 Europe/Berlin</time></article>',
    now: new Date('2026-12-29T01:00:00Z'), timeZone: 'UTC',
  })
  assert.deepEqual([a.startDate, b.startDate, c.startDate], ['2026-12-28', '2026-12-28', '2026-12-29'])
  assert.equal(b.startIso, '2026-12-28T16:00:00.000Z')
  assert.equal(b.endIso, '2026-12-28T17:30:00.000Z')
})

test('article arrival offsets do not override the shared event duration', () => {
  const drafts = extractCalendarDrafts({
    html: '<header>2026-12-30 Europe/Paris · 90-minute workshop</header>'
      + '<article><h2>Arrivals</h2><time>09:30</time><p>Arrive 15 minutes early</p></article>'
      + '<article><h2>Unrelated</h2><time>10:30</time><p>Parking is 5 minutes away</p></article>'
      + '<article><h2>Explicit duration</h2><time>11:30</time><p>Duration: 30 minutes</p></article>'
      + '<article><h2>Explicit time duration</h2><time>12:30 (120 minutes)</time></article>'
      + '<article><h2>Simple duration field</h2><time>17:00</time><p>45 minutes.</p></article>'
      + '<article><h2>Localized duration</h2><time>08:00</time><p>Duração: 30 minutos</p></article>'
      + '<article><h2>Localized duration B</h2><time>11:00</time><p>Duración: 2 horas</p></article>'
      + '<article><h2>Clock minutes</h2><time>14点30分</time></article>'
      + '<article><h2>Chinese duration field</h2><time>15:00</time><p>时长：45分钟</p></article>',
    now: new Date('2026-12-20T12:00:00Z'), timeZone: 'UTC',
  })
  assert.deepEqual(drafts.map(d => (Date.parse(d.endIso) - Date.parse(d.startIso)) / 60000), [90, 90, 30, 120, 45, 30, 120, 90, 45])
})

test('explicit compound article durations are retained as a whole', () => {
  const header = '<header>2026-12-30 Europe/Paris · 90-minute workshop</header>'
  const drafts = extractCalendarDrafts({
    html: header
      + '<article><h2>A</h2><time>09:30</time><p>Duration: 1 hour 30 minutes</p></article>'
      + '<article><h2>B</h2><time>10:30</time><p>Duration: 2 hours and 15 minutes</p></article>'
      + '<article><h2>C</h2><time>11:30 (1 hour 30 minutes)</time></article>'
      + '<article><h2>D</h2><time>12:30 (2 hours 15 minutes)</time></article>'
      + '<article><h2>E</h2><time>13:30</time><p>45 minutes</p></article>'
      + '<article><h2>F</h2><time>14:30</time><p>Arrive 10 minutes early</p></article>'
      + '<article><h2>G</h2><time>15:30 (2 hours, 15 minutes)</time></article>'
      + '<article><h2>H</h2><time>16:30</time><p>2 hours 15 minutes</p></article>',
    now: new Date('2026-12-20T12:00:00Z'), timeZone: 'UTC',
  })
  assert.deepEqual(drafts.map(d => (Date.parse(d.endIso) - Date.parse(d.startIso)) / 60000), [90, 135, 90, 135, 45, 90, 135, 135])
  const [withoutDefault] = extractCalendarDrafts({
    html: '<header>2026-12-30 Europe/Paris</header>'
      + '<article><h2>Talk</h2><time>09:30</time><p>Duração: 30 minutos</p></article>',
    now: new Date('2026-12-20T12:00:00Z'), timeZone: 'UTC',
  })
  assert.equal((Date.parse(withoutDefault.endIso) - Date.parse(withoutDefault.startIso)) / 60000, 30)
})

test('localized article clock quantities do not override shared or explicit durations', () => {
  const now = new Date('2026-12-20T12:00:00Z')
  const cases = [
    ['às 15 horas', '15:00', 90], ['a las 15 horas', '15:00', 90],
    ['às 14h e 30min', '14:30', 90], ['a las 14h y 30min', '14:30', 90],
    ['às 15 horas por 45 minutos', '15:00', 45],
    ['às 15 horas, dura 2 horas e meia', '15:00', 150],
    ['a las 15 horas, dura 2 horas y media', '15:00', 150],
    ['às 14h e 30min (45 minutes)', '14:30', 45],
    ['14点30分', '14:30', 90],
  ]
  const html = '<header>2026-12-30 Europe/Paris · 90 minutes</header>' + cases.map(([clock], i) =>
    '<article><h2>Session ' + i + '</h2><time>' + clock + '</time></article>').join('')
  const drafts = extractCalendarDrafts({ html, now, timeZone: 'UTC' })
  for (const [i, [clock, start, duration]] of cases.entries()) {
    assert.equal(drafts[i].startTime, start, clock)
    assert.equal((Date.parse(drafts[i].endIso) - Date.parse(drafts[i].startIso)) / 60000, duration, clock)
  }
})

test('unzoned relative calendar context is resolved in each candidate zone', () => {
  const html = '<header>Today · 90 minutes</header>'
    + '<article><h2>A</h2><time>09:30 America/New_York</time></article>'
    + '<article><h2>B</h2><time>17:00 Europe/Berlin</time></article>'
    + '<article><h2>C</h2><time>12:00</time></article>'
  const drafts = extractCalendarDrafts({ html, now: new Date('2026-12-29T01:00:00Z'), timeZone: 'UTC' })
  assert.deepEqual(drafts.map(d => d.startDate), ['2026-12-28', '2026-12-29', '2026-12-29'])
  assert.equal(drafts[0].startIso, '2026-12-28T14:30:00.000Z')
})

test('explicit article durations survive relative wording and unrelated quantities', () => {
  for (const shared of ['', '90 minutes']) {
    const cases = [
      ['The session lasts 45 minutes before lunch.', 45],
      ['The session lasts 45 minutes before lunch, followed by a 15-minute break.', 45],
      ['Duration: 2 hours before lunch, followed by a 15-minute break.', 120],
      ['Duration: 1 hour 30 minutes before lunch.', 90],
      ['La sesión dura 45 minutos antes de comer.', 45],
      ['Arrive 15 minutes early.', shared ? 90 : 60],
    ]
    const html = '<header>2026-12-30 Europe/Paris ' + shared + '</header>'
      + cases.map(([description], i) => '<article><h2>Session ' + i + '</h2><time>09:30</time><p>' + description + '</p></article>').join('')
    const drafts = extractCalendarDrafts({ html, now: new Date('2026-12-20T12:00:00Z'), timeZone: 'UTC' })
    assert.deepEqual(drafts.map(d => (Date.parse(d.endIso) - Date.parse(d.startIso)) / 60000), cases.map(([, duration]) => duration))
  }
})

test('extracts selected text using page context without overwriting explicit selection', () => {
  const [draft] = extractCalendarDrafts({
    html: scheduleHtml,
    selection: '17:00 Evening session Studio 1 · South wing',
    pageTitle: 'Studio Schedule',
    now: new Date('2026-05-11T08:00:00Z'),
    timeZone: 'America/New_York',
  })
  assert.equal(draft.startDate, '2026-05-14')
  assert.equal(draft.startTime, '17:00')
  assert.equal(draft.endTime, '18:30')
})

test('DST spring-forward gap, spring-forward crossing, and fall-back overlap are handled accurately', () => {
  // Spring-forward nonexistent wall time 02:30 -> adjusted to 03:30 EDT (-04:00 = 07:30Z)
  const [gap] = extractCalendarDrafts({
    text: dstFixtures.springForwardGap.text,
    timeZone: dstFixtures.springForwardGap.timeZone,
    now: new Date(dstFixtures.springForwardGap.now),
  })
  assert.equal(gap.dstStatus, 'gap')
  assert.equal(gap.startTime, '03:30')
  assert.equal(gap.startIso, '2026-03-08T07:30:00.000Z')
  assert.ok(gap.warnings.some((w) => w.code === 'dst-gap'))

  // Crossing spring-forward: 01:30 EST (06:30Z) + 90 min = 08:00Z = 04:00 EDT
  const [crossSpring] = extractCalendarDrafts({
    text: dstFixtures.springForwardCross.text,
    timeZone: dstFixtures.springForwardCross.timeZone,
    now: new Date(dstFixtures.springForwardCross.now),
  })
  assert.equal(crossSpring.startIso, '2026-03-08T06:30:00.000Z')
  assert.equal(crossSpring.endIso, '2026-03-08T08:00:00.000Z')
  assert.equal(crossSpring.endTime, '04:00')
  assert.ok(crossSpring.warnings.some((w) => w.code === 'dst-transition-crossed'))

  // Fall-back ambiguous wall time 01:30 occurs twice (EDT 05:30Z and EST 06:30Z)
  const [fallBack] = extractCalendarDrafts({
    text: dstFixtures.fallBackAmbiguous.text,
    timeZone: dstFixtures.fallBackAmbiguous.timeZone,
    now: new Date(dstFixtures.fallBackAmbiguous.now),
  })
  assert.equal(fallBack.dstStatus, 'ambiguous')
  assert.equal(fallBack.dstAlternatives.length, 2)
  assert.equal(fallBack.startIso, '2026-11-01T05:30:00.000Z') // earlier (EDT) default
  assert.ok(fallBack.warnings.some((w) => w.code === 'dst-ambiguous'))

  // Switching disambiguation to 'later' selects EST (06:30Z)
  const later = normalizeCalendarDraft({ ...fallBack, dstDisambiguation: 'later', endTime: null, durationMinutes: 60 })
  assert.equal(later.startIso, '2026-11-01T06:30:00.000Z')
  assert.equal(later.endIso, '2026-11-01T07:30:00.000Z')

  // Crossing fall-back: 00:30 EDT (04:30Z) + 120 min = 06:30Z = 01:30 EST
  const [crossFall] = extractCalendarDrafts({
    text: dstFixtures.fallBackCross.text,
    timeZone: dstFixtures.fallBackCross.timeZone,
    now: new Date(dstFixtures.fallBackCross.now),
  })
  assert.equal(crossFall.startIso, '2026-11-01T04:30:00.000Z')
  assert.equal(crossFall.endIso, '2026-11-01T06:30:00.000Z')
  assert.equal(crossFall.endTime, '01:30')

  // Direct DST helper sanity check
  const direct = zonedWallTimeToUtc({ year: 2026, month: 11, day: 1, hour: 1, minute: 30 }, 'America/New_York', {
    disambiguation: 'later',
  })
  assert.equal(direct.iso, '2026-11-01T06:30:00.000Z')
})

test('relative time, meridiem, and timezone ambiguity emit structured warnings', () => {
  const now = new Date(relFixtures.now)
  const [d1] = extractCalendarDrafts({ text: relFixtures.cases.nextFridayMeridiem, now, timeZone: relFixtures.timeZone })
  assert.ok(d1.warnings.some((w) => w.code === 'relative-next-week-ambiguous'))
  assert.ok(d1.warnings.some((w) => w.code === 'meridiem-ambiguous'))

  const [d2] = extractCalendarDrafts({ text: relFixtures.cases.zhNextWednesday, now, timeZone: relFixtures.timeZone })
  assert.equal(d2.startTime, '14:00')
  assert.ok(d2.warnings.some((w) => w.code === 'relative-next-week-ambiguous'))

  const [d3] = extractCalendarDrafts({ text: relFixtures.cases.ambiguousTimezone, now, timeZone: 'UTC' })
  assert.ok(d3.warnings.some((w) => w.code === 'timezone-ambiguous'))
})

test('minutes in a Chinese clock time are not used as the event duration', () => {
  const cases = [
    ['明天下午3点15分开会', '15:15', '16:15'],
    ['明天下午3时15分开会', '15:15', '16:15'],
    ['明天下午3:15分开会', '15:15', '16:15'],
    ['明天上午9点05分开会', '09:05', '10:05'],
    ['明天下午3点15分开会30分钟', '15:15', '15:45'],
    ['明天下午3点15分开会30分', '15:15', '15:45'],
    ['明天下午3点15分开会2小时', '15:15', '17:15'],
    ['明天下午3点15分开会半小时', '15:15', '15:45'],
    // Durations and ranges that already worked
    ['明天下午3点开30分钟的会', '15:00', '15:30'],
    ['明天下午3点开会30分', '15:00', '15:30'],
    ['明天下午3点开会，时长：30分', '15:00', '15:30'],
    ['明天下午3点开会，用时15分', '15:00', '15:15'],
    ['明天下午3点开会.30分', '15:00', '15:30'],
    ['明天下午3点15分到4点30分开会', '15:15', '16:30'],
    ['明天下午3时15分至4时30分开会', '15:15', '16:30'],
  ]
  for (const [text, startTime, endTime] of cases) {
    const [draft] = extractCalendarDrafts({ text, now: new Date('2026-05-11T04:00:00Z'), timeZone: 'Asia/Shanghai' })
    assert.deepEqual([draft.startTime, draft.endTime], [startTime, endTime], text)
  }
})

test('Chinese events, overnight cross-day, all-day multi-day, reminders, and UTF-8 .ics folding', () => {
  // 1. Chinese timed event with location and attendees
  const [cn] = extractCalendarDrafts({
    text: cnFixtures.chineseMeeting.text,
    timeZone: cnFixtures.chineseMeeting.timeZone,
    now: new Date(cnFixtures.chineseMeeting.now),
  })
  assert.equal(cn.kind, 'event')
  assert.equal(cn.startDate, '2026-05-12')
  assert.equal(cn.startTime, '14:30')
  assert.equal(cn.endTime, '16:00')
  assert.equal(cn.location, '上海张江科研楼302室')
  assert.equal(cn.attendees.length, 2)
  assert.equal(cn.hasInvites, true)
  // Default .ics preview must NOT emit ATTENDEE or METHOD:REQUEST
  const icsPublish = buildIcs(cn, { includeAttendees: false })
  assert.match(icsPublish, /METHOD:PUBLISH/)
  assert.doesNotMatch(icsPublish, /ATTENDEE/)
  // Explicit includeAttendees emits METHOD:REQUEST + ATTENDEE lines
  const icsInvite = buildIcs(cn, { includeAttendees: true })
  assert.match(icsInvite, /METHOD:REQUEST/)
  assert.match(icsInvite, /ATTENDEE;.*mailto:wang@example\.test/)

  // Verify every folded line is <= 75 UTF-8 octets and decodes cleanly without U+FFFD replacement chars
  const longCjkLine = 'SUMMARY:' + '模型评测进度同步会与跨时区会议纪要'.repeat(4)
  const folded = foldIcsLine(longCjkLine)
  const encoder = new TextEncoder()
  for (const part of folded.split('\r\n')) {
    assert.ok(encoder.encode(part).length <= 75, `Line exceeded 75 bytes: ${encoder.encode(part).length}`)
    assert.ok(!part.includes('\uFFFD'))
  }
  assert.equal(folded.replace(/\r\n /g, ''), longCjkLine)

  // 2. Chinese overnight cross-day (晚上10点到次日凌晨1点)
  const [overnight] = extractCalendarDrafts({
    text: cnFixtures.chineseOvernight.text,
    timeZone: cnFixtures.chineseOvernight.timeZone,
    now: new Date(cnFixtures.chineseOvernight.now),
  })
  assert.equal(overnight.startDate, '2026-05-11')
  assert.equal(overnight.startTime, '22:00')
  assert.equal(overnight.endDate, '2026-05-12')
  assert.equal(overnight.endTime, '01:00')
  assert.equal(overnight.crossesDay, true)
  assert.equal(overnight.location, '北京数据中心B座')

  // 3. Multi-day all-day event (RFC 5545 exclusive DTEND = 20260504)
  const [allDay] = extractCalendarDrafts({
    text: cnFixtures.chineseAllDayMulti.text,
    timeZone: cnFixtures.chineseAllDayMulti.timeZone,
    now: new Date(cnFixtures.chineseAllDayMulti.now),
  })
  assert.equal(allDay.allDay, true)
  assert.equal(allDay.startDate, '2026-05-01')
  assert.equal(allDay.endDate, '2026-05-03')
  assert.equal(allDay.exclusiveEndDate, '2026-05-04')
  const allDayIcs = buildIcs(allDay)
  assert.match(allDayIcs, /DTSTART;VALUE=DATE:20260501/)
  assert.match(allDayIcs, /DTEND;VALUE=DATE:20260504/)

  // 4. Chinese reminder -> VTODO
  const [rem] = extractCalendarDrafts({
    text: cnFixtures.chineseReminder.text,
    timeZone: cnFixtures.chineseReminder.timeZone,
    now: new Date(cnFixtures.chineseReminder.now),
  })
  assert.equal(rem.kind, 'reminder')
  assert.equal(rem.dueDate, '2026-05-12')
  assert.equal(rem.dueTime, '09:00')
  const remIcs = buildIcs(rem)
  assert.match(remIcs, /BEGIN:VTODO/)
  assert.match(remIcs, /DUE:20260512T010000Z/)

  // 5. English overnight (22:00 - 01:30)
  const [enOvernight] = extractCalendarDrafts({
    text: cnFixtures.englishOvernight.text,
    timeZone: cnFixtures.englishOvernight.timeZone,
    now: new Date(cnFixtures.englishOvernight.now),
  })
  assert.equal(enOvernight.startDate, '2026-06-10')
  assert.equal(enOvernight.endDate, '2026-06-11')
  assert.equal(enOvernight.crossesDay, true)
})

const extractAt = (selection, now = '2026-12-26T23:00:00Z') =>
  extractCalendarDrafts({ selection, now: new Date(now), timeZone: 'America/Sao_Paulo' })[0]
const hasWarning = (draft, code) => draft.warnings.some((w) => w.code === code)

test('a date without a year that already passed moves to next year and says so', () => {
  for (const text of ['Meeting Jan 5 at 3pm', 'Meeting 5 January at 3pm', '1月5日 15:00 开会']) {
    const draft = extractAt(text)
    assert.equal(draft.startDate, '2027-01-05', text)
    assert.ok(hasWarning(draft, 'date-year-inferred'), text)
  }
  assert.equal(extractAt('Meeting Dec 25').startDate, '2027-12-25')
  for (const [text, date] of [['Meeting Dec 26', '2026-12-26'], ['Meeting Dec 31', '2026-12-31'], ['Meeting Jan 5, 2026', '2026-01-05']]) {
    const draft = extractAt(text)
    assert.equal(draft.startDate, date, text)
    assert.ok(!hasWarning(draft, 'date-year-inferred'), text)
  }
})

test('date ranges can cross the new year', () => {
  for (const [text, now] of [
    ['Offsite Dec 30 - Jan 2'],
    ['Offsite Dec 30 - Jan 2', '2027-01-01T15:00:00Z'],
    ['Offsite Dec 30 - Jan 2, 2027'],
    ['12月30日至1月2日 团建'],
    ['2026年12月30日至1月2日 团建'],
    ['Férias de 30 de dezembro a 2 de janeiro'],
  ]) {
    const draft = extractAt(text, now)
    assert.deepEqual([draft.startDate, draft.endDate], ['2026-12-30', '2027-01-02'], text)
    assert.deepEqual(draft.errors, [], text)
  }
  const past = extractAt('Offsite Jan 5 - 7')
  assert.deepEqual([past.startDate, past.endDate], ['2027-01-05', '2027-01-07'])
  assert.ok(hasWarning(past, 'date-year-inferred'))
})

test('reads Portuguese and Spanish dates and times', () => {
  const cases = [
    ['Reunião hoje às 21h', '2026-12-26', '21:00'],
    ['Reunião amanhã às 15h', '2026-12-27', '15:00'],
    ['Reunião depois de amanhã às 15:00', '2026-12-28', '15:00'],
    ['Reunión hoy a las 21:00', '2026-12-26', '21:00'],
    ['Reunión mañana a las 15:00', '2026-12-27', '15:00'],
    ['Reunión pasado mañana 3 de la tarde', '2026-12-28', '15:00'],
    ['Llamada a las 9 de la mañana', '2026-12-26', '09:00'],
    ['Llamada mañana por la mañana a las 10:00', '2026-12-27', '10:00'],
    ['Café amanhã 3 da tarde', '2026-12-27', '15:00'],
    ['Reunião amanhã às 20h da noite', '2026-12-27', '20:00'],
    ['Reunião amanhã às 15h30min', '2026-12-27', '15:30'],
    ['Cita mañana a las 9h y 30', '2026-12-27', '09:30'],
    ['Reunião amanhã às 9h e 10 convidados', '2026-12-27', '09:00'],
    ['Reunião amanhã às 9h e 30 convidados', '2026-12-27', '09:00'],
    ['Reunião amanhã com 9 a 11 pessoas', '2026-12-27', null],
    ['Cita mañana a las 20:00 de la noche', '2026-12-27', '20:00'],
    ['Festa amanhã às 12 da noite', '2026-12-27', '00:00'],
    ['Convite amanhã às 15 pessoas', '2026-12-27', null],
    ['Dentista 12/01/2027 às 09:30', '2027-01-12', '09:30'],
    ['Entrega 31/12/2026', '2026-12-31', null],
    ['Dinner 31/12/2026', '2026-12-31', null],
    ['5 de janeiro 20:00', '2027-01-05', '20:00'],
    ['Consulta 5 de janeiro de 2027 às 14h30', '2027-01-05', '14:30'],
    ['Cita 5 de enero de 2027 a las 15:00', '2027-01-05', '15:00'],
    ['Reunião sexta-feira 14h30', '2027-01-01', '14:30'],
    ['Reunião segunda-feira 10h', '2026-12-28', '10:00'],
    ['Reunión el viernes a las 15:00', '2027-01-01', '15:00'],
    ['Almoço no sábado às 12h', '2026-12-26', '12:00'],
  ]
  for (const [text, date, time] of cases) {
    const draft = extractAt(text)
    assert.deepEqual([draft.startDate, draft.startTime], [date, time], text)
  }
  for (const text of ['Reunião dia 5 às 15h', 'Reunião na sala 2 às 15h', 'Reunião amanhã às 15', 'Cita mañana a las 15', 'Reunião às 15 horas']) assert.equal(extractAt(text).startTime, '15:00', text)
  for (const text of ['Reunião das 14h às 16h', 'Reunião das 14 às 16', 'Reunião amanhã às 14h00min até 16h', 'Reunión mañana de 2 a 4 de la tarde']) {
    const draft = extractAt(text)
    assert.deepEqual([draft.startTime, draft.endTime], ['14:00', '16:00'], text)
  }
})

test('minutes in a localized clock do not become the event duration', () => {
  for (const clock of ['14h30', '14h30min', '14h e 30min', '14h y 30min']) {
    for (const [phrase, endTime] of [
      [`Reunião amanhã às ${clock}`, '15:30'],
      [`Reunião amanhã às ${clock} por 45 min`, '15:15'],
      [`Cita mañana a las ${clock}`, '15:30'],
      [`Cita mañana a las ${clock} por 45 min`, '15:15'],
    ]) {
      const draft = extractAt(phrase)
      assert.deepEqual([draft.startTime, draft.endTime], ['14:30', endTime], phrase)
    }
  }
  assert.equal(extractAt('Reunião amanhã às 14h de 30min').endTime, '14:30')
  assert.equal(extractAt('Meeting Jan 5 at 2pm, 45 min').endTime, '14:45')
})

test('a yearless February 29 resolves to the next actual leap day', () => {
  for (const [text, now, date] of [
    ['Meeting Feb 29', '2026-12-26T23:00:00Z', '2028-02-29'],
    ['Consulta 29 de fevereiro às 14h', '2026-12-26T23:00:00Z', '2028-02-29'],
    ['Cita 29 de febrero a las 14h', '2096-03-01T23:00:00Z', '2104-02-29'],
    ['Meeting Feb 29', '2028-02-29T12:00:00Z', '2028-02-29'],
  ]) {
    const draft = extractAt(text, now)
    assert.equal(draft.startDate, date, text)
    assert.equal(hasWarning(draft, 'date-year-inferred'), !now.startsWith(date.slice(0, 4)), text)
  }
  const invalid = extractAt('Meeting Feb 29, 2027')
  assert.equal(invalid.startDate, '2027-02-29')
  assert.ok(invalid.errors.some((err) => err.code === 'INVALID_START'))
})

test('does not read ordinary words, durations or an unsigned numeric date as Portuguese or Spanish', () => {
  for (const text of [
    'Escolher a segunda opção',
    'Revisar a sexta parte',
    'Comprar a terça parte',
    'Call Domingo about the set, mar and dom',
    'Finish the 8h shift report',
    'Reunião de 2h sobre o orçamento',
    'Meeting 1/12/2027',
    'Meeting with João in El Paso 1/12/2027',
  ]) {
    const draft = extractAt(text)
    assert.equal(draft.startDate, '2026-12-26', text)
    assert.equal(draft.allDay, true, text)
    assert.ok(hasWarning(draft, 'date-inferred-today'), text)
  }
})

test('an explicit Portuguese or Spanish hour duration retains its hours', () => {
  for (const [text, startTime, endTime] of [
    ['Reunião amanhã às 14h por 1h30min', '14:00', '15:30'],
    ['Cita mañana a las 14h por 2h', '14:00', '16:00'],
    ['Reunião amanhã por 2h às 14h', '14:00', '16:00'],
    ['Cita mañana durante 1h30min a las 14h', '14:00', '15:30'],
    ['Reunião amanhã de 14h às 16h', '14:00', '16:00'],
    ['Reunião amanhã às 14h30min durante 1h30min', '14:30', '16:00'],
    ['Cita mañana a las 14h30min por 1h 30 minutos', '14:30', '16:00'],
    ['Reunião amanhã às 14h por 1h e 30min', '14:00', '15:30'],
    ['Cita mañana a las 14h por 1h y 30 minutos', '14:00', '15:30'],
    ['Reunião amanhã às 14h por 2h e 30 participantes', '14:00', '16:00'],
    ['Reunião amanhã às 14h30min por 45 min', '14:30', '15:15'],
    ['Meeting tomorrow at 2pm for 45 minutes', '14:00', '14:45'],
  ]) {
    const draft = extractAt(text)
    assert.deepEqual([draft.startTime, draft.endTime], [startTime, endTime], text)
    assert.deepEqual(draft.errors, [], text)
  }
})

test('explicit years on both localized range endpoints and multi-day end dates are preserved', () => {
  for (const [text, startDate, endDate, startTime, endTime] of [
    ['Reunião de 10 a 12 de janeiro de 2027 às 14h', '2027-01-10', '2027-01-12', '14:00', '14:00'],
    ['Reunión del 10 al 12 de enero de 2027 a las 15:00', '2027-01-10', '2027-01-12', '15:00', '15:00'],
    ['Férias 30 de dezembro de 2026 a 2 de janeiro de 2027', '2026-12-30', '2027-01-02', null, null],
    ['Viaje 30 de diciembre de 2026 hasta 2 de enero', '2026-12-30', '2027-01-02', null, null],
    ['Viagem 30 de dezembro de 2026 a 2 de janeiro de 2027, 22h às 1h', '2026-12-30', '2027-01-02', '22:00', '01:00'],
    ['Meeting Dec 30 - Jan 2, 2027, 22:00 - 01:00', '2026-12-30', '2027-01-02', '22:00', '01:00'],
    ['12月30日至1月2日 22:00-01:00 团建', '2026-12-30', '2027-01-02', '22:00', '01:00'],
    ['Reunião amanhã das 22h às 1h', '2026-12-27', '2026-12-28', '22:00', '01:00'],
    ['Meeting tomorrow 22:00 - 01:00', '2026-12-27', '2026-12-28', '22:00', '01:00'],
  ]) {
    const draft = extractAt(text)
    assert.deepEqual([draft.startDate, draft.endDate, draft.startTime, draft.endTime], [startDate, endDate, startTime, endTime], text)
    assert.deepEqual(draft.errors, [], text)
  }
})

test('localized explicit durations keep spelled-out units, decimal commas and hour-minute totals', () => {
  for (const [text, endTime] of [
    ['Reunião amanhã às 14h por 2 horas', '16:00'],
    ['Reunião amanhã às 14h por 1,5 horas', '15:30'],
    ['Reunião amanhã às 14h durante 1 hora e 30 minutos', '15:30'],
    ['Reunião amanhã às 14h por 1 hora e 5 minutos', '15:05'],
    ['Reunião amanhã às 14h por 2 horas e 30 participantes', '16:00'],
    ['Reunião amanhã às 14h por 45 minutos', '14:45'],
    ['Reunião amanhã durante 2 horas às 14h', '16:00'],
    ['Cita mañana a las 14h por 2 horas', '16:00'],
    ['Cita mañana a las 14h durante 1,5 horas', '15:30'],
    ['Cita mañana a las 14h durante 1 hora y 30 minutos', '15:30'],
    ['Cita mañana durante 45 minutos a las 14h', '14:45'],
    ['Reunião amanhã às 14 horas', '15:00'],
    ['Meeting tomorrow at 2pm for 2 hours', '16:00'],
  ]) {
    const draft = extractAt(text)
    assert.deepEqual([draft.startTime, draft.endTime, draft.errors], ['14:00', endTime, []], text)
  }
})

test('localized clock times remain timed events before an explicit duration', () => {
  for (const [text, end] of [
    ['Reunião amanhã às 14 horas por 45 minutos', '14:45'],
    ['Reunião amanhã às 14 durante 2 horas', '16:00'],
    ['Cita mañana a las 14 horas durante 1h30min', '15:30'],
  ]) {
    const draft = extractAt(text)
    assert.deepEqual([draft.allDay, draft.startTime, draft.endTime], [false, '14:00', end], text)
  }
  assert.equal(extractAt('Convite amanhã às 14 por grupo').startTime, null)
})

test('spoken Portuguese and Spanish half hours count towards the event duration', () => {
  for (const [text, end] of [
    ['Reunião amanhã às 14h por meia hora', '14:30'],
    ['Reunião amanhã às 14 horas por uma hora e meia', '15:30'],
    ['Reunião amanhã às 14h por 2 horas e meia', '16:30'],
    ['Cita mañana a las 14h durante media hora', '14:30'],
    ['Cita mañana a las 14h durante una hora y media', '15:30'],
    ['Cita mañana a las 14h durante 1 hora y media', '15:30'],
    ['Reunião amanhã às 14h por 2 horas e meia dúzia de convidados', '16:00'],
  ]) {
    const draft = extractAt(text)
    assert.deepEqual([draft.startTime, draft.endTime, draft.errors], ['14:00', end, []], text)
  }
})

test('invalid localized clock or range endpoints do not silently become a valid event', () => {
  for (const [text, startTime, endTime] of [
    ['Reunião amanhã às 14h99', '14:99', null],
    ['Reunião amanhã das 14h às 25h', '14:00', '25:00'],
    ['Cita mañana de 14h a 25h', '14:00', '25:00'],
    ['Reunião amanhã das 25h às 14h', '25:00', '14:00'],
    ['Cita mañana a las 14:99', '14:99', null],
    ['Reunião amanhã às 25 horas', '25:00', null],
    ['Reunião amanhã das 14h às 14h99', '14:00', '14:99'],
  ]) {
    const draft = extractAt(text)
    assert.deepEqual([draft.allDay, draft.startTime, draft.endTime], [false, startTime, endTime], text)
    assert.ok(draft.errors.length, text)
  }
  const overnight = extractAt('Reunião amanhã das 22h às 1h')
  assert.deepEqual([overnight.startTime, overnight.endTime, overnight.errors], ['22:00', '01:00', []])
})

test('a clock after a date separator is not a second date or a time range', () => {
  for (const [clock, expected] of [['00:30', '00:30'], ['10:30', '10:30'], ['10 am', '10:00']]) {
    const draft = extractAt('Meeting Feb 5 - ' + clock)
    assert.deepEqual([draft.startDate, draft.endDate, draft.startTime, draft.errors],
      ['2027-02-05', '2027-02-05', expected, []])
  }
})

test('impossible dates never default to today, even for all-day reminders', () => {
  for (const [text, expected] of [
    ['Reunião 31 de fevereiro de 2027 às 14h', '2027-02-31'],
    ['Reunión 29 de febrero de 2027', '2027-02-29'],
    ['Reunião 31/02/2027', '2027-02-31'],
  ]) {
    const draft = extractAt(text)
    assert.equal(draft.startDate, expected)
    assert.ok(draft.errors.length)
    assert.ok(!hasWarning(draft, 'date-inferred-today'))
    const [reminder] = extractCalendarDrafts({ text, defaultKind: 'reminder' })
    assert.equal(reminder.dueDate, expected)
    assert.ok(reminder.errors.length)
  }
})

test('unresolvable localized date ranges retain invalid endpoints for correction rather than collapsing', () => {
  for (const [text, startSuffix, endSuffix] of [
    ['Reunião de 12 a 10 de janeiro de 2027 às 14h', '-01-12', '-01-10'],
    ['Férias de 28 de fevereiro a 31 de fevereiro', '-02-28', '-02-31'],
    ['2027-02-28 to 2027-02-31', '-02-28', '-02-31'],
    ['Feb 28-31, 2027', '-02-28', '-02-31'],
    ['2027年2月28日至2月31日', '-02-28', '-02-31'],
    ['Viaje de 31 de febrero a 2 de marzo', '-02-31', '-03-02'],
    ['Férias de 31 de dezembro de 2027 a 2 de janeiro de 2027', '-12-31', '-01-02'],
  ]) {
    const draft = extractAt(text)
    assert.ok(draft.startDate.endsWith(startSuffix), text)
    assert.ok(draft.endDate.endsWith(endSuffix), text)
    assert.ok(draft.errors.length, text)
  }
})

test('an invalid localized calendar range cannot be saved until its invalid field is repaired', async () => {
  const provider = createMockProvider()
  const saved = []
  const session = createCalendarSession({
    platform: 'darwin', provider, now: () => new Date('2026-12-26T23:00:00Z'), timeZone: 'America/Sao_Paulo',
    saveFile: async (payload) => { saved.push(payload); return { canceled: false, filePath: '/tmp/fixture.ics' } },
  })
  for (const [text, repair] of [
    ['Reunião 31 de fevereiro de 2027 às 14h', { startDate: '2027-02-28', endDate: '2027-02-28' }],
    ['Reunião amanhã das 14h às 25h', { endTime: '16:00' }],
    ['Reunião amanhã às 14h99', { startTime: '14:30' }],
    ['Férias de 28 de fevereiro a 31 de fevereiro', { endDate: '2027-03-01' }],
  ]) {
    let state = await session.request({ action: 'extract', text })
    assert.ok(state.draft.errors.length, text)
    assert.equal(state.ics, '', text)
    state = await session.request({ action: 'update', patch: { title: 'Revised fixture title' } })
    assert.ok(state.draft.errors.length, text)
    await assert.rejects(session.request({ action: 'commit', mode: 'ics', revision: state.revision, approved: true }),
      (err) => err.code === 'VALIDATION_ERROR')
    state = await session.request({ action: 'update', patch: { [Object.keys(repair)[0]]: '' } })
    assert.ok(state.draft.errors.length, text)
    assert.equal(state.ics, '', text)
    for (const [field, value] of Object.entries(repair)) {
      state = await session.request({ action: 'update', patch: { [field]: value } })
    }
    assert.deepEqual(state.draft.errors, [], text)
    assert.ok(state.ics.length, text)
  }
  assert.deepEqual(saved, [])
  assert.deepEqual(provider.created, [])
})

test('an invalid time zone remains invalid across unrelated calendar edits', async () => {
  for (const text of [
    '2026-12-29 14:00 America/New_York Training 60 minutes',
    'Remind me 2026-12-29 14:00 America/New_York Training',
    '2026-12-29 America/New_York All day training',
  ]) {
    const saved = []
    const session = createCalendarSession({
      platform: 'linux', provider: { available: false },
      now: () => new Date('2026-12-20T12:00:00Z'), timeZone: 'UTC',
      saveFile: async (payload) => { saved.push(payload); return { canceled: false, filePath: 'fixture.ics' } },
    })
    const original = await session.request({ action: 'extract', text })
    assert.equal(original.draft.timeZone, 'America/New_York')
    for (const badZone of ['Not/AZone', '']) {
      let state = await session.request({ action: 'update', patch: { timeZone: badZone } })
      assert.ok(state.draft.errors.some(e => e.code === 'INVALID_TIMEZONE'))
      assert.equal(state.draft.timeZone, badZone)
      state = await session.request({ action: 'update', patch: { title: 'Revised training', location: 'Room B' } })
      assert.ok(state.draft.errors.some(e => e.code === 'INVALID_TIMEZONE'))
      assert.equal(state.draft.timeZone, badZone)
      assert.equal(state.ics, '')
      await assert.rejects(session.request({ action: 'commit', mode: 'ics', revision: state.revision, approved: true }),
        err => err.code === 'VALIDATION_ERROR')
      assert.deepEqual(saved, [])
    }
    const repaired = await session.request({ action: 'update', patch: { timeZone: 'America/New_York' } })
    assert.deepEqual(repaired.draft.errors, [])
    assert.equal(repaired.draft.startIso, original.draft.startIso)
    assert.equal(repaired.draft.endIso, original.draft.endIso)
    assert.equal((await session.request({ action: 'commit', mode: 'ics', revision: repaired.revision, approved: true })).status, 'saved')
    assert.equal(saved.length, 1)
  }
  const missing = normalizeCalendarDraft({ title: 'Default zone' }, { defaultTz: 'UTC' })
  assert.equal(missing.timeZone, 'UTC')
  assert.deepEqual(missing.errors, [])
})

test('same-name calendars refuse ambiguous title-only selection and resolve unambiguously by calendarId', () => {
  const tagged = tagDuplicateCalendars(sameNameCals)
  assert.equal(tagged[0].duplicateName, true)
  assert.equal(tagged[0].displayName, 'Work (iCloud)')
  assert.equal(tagged[1].duplicateName, true)
  assert.equal(tagged[1].displayName, 'Work (Exchange)')
  assert.equal(tagged[2].duplicateName, false)

  assert.throws(
    () => resolveCalendarTarget(sameNameCals, { calendarName: 'Work' }),
    (err) => err.code === 'AMBIGUOUS_CALENDAR' && err.matches.length === 2,
  )
  assert.throws(
    () => resolveCalendarTarget(sameNameCals, { calendarId: 'cal-holidays' }),
    (err) => err.code === 'CALENDAR_READ_ONLY',
  )
  const resolved = resolveCalendarTarget(sameNameCals, { calendarId: 'cal-icloud-work' })
  assert.equal(resolved.id, 'cal-icloud-work')
  assert.equal(resolved.source, 'iCloud')
})

test('create, invite, and duplicate writes are enforced separately with one-shot revisions', async () => {
  const provider = createMockProvider()
  const savedFiles = []
  const session = createCalendarSession({
    platform: 'darwin',
    provider,
    saveFile: async (payload) => {
      savedFiles.push(payload)
      return { canceled: false, filePath: '/tmp/' + payload.defaultPath }
    },
    now: () => new Date('2026-05-10T02:00:00Z'),
    timeZone: 'Asia/Shanghai',
  })

  // Extract Chinese meeting WITH attendees
  const p1 = await session.request({ action: 'extract', text: cnFixtures.chineseMeeting.text })
  assert.equal(p1.revision, 1)
  assert.equal(p1.draft.attendees.length, 2)

  // Missing explicit approval is rejected
  await assert.rejects(
    session.request({ action: 'commit', mode: 'native', revision: 1 }),
    (err) => err.code === 'APPROVAL_REQUIRED',
  )

  // Attendees present without inviteDecision -> blocked
  const needInvite = await session.request({ action: 'commit', mode: 'native', revision: 1, approved: true })
  assert.equal(needInvite.status, 'needs-invite-decision')
  assert.equal(provider.created.length, 0)

  // send-invites without matching approvedAttendees -> blocked
  const mismatchInvite = await session.request({
    action: 'commit',
    mode: 'ics',
    revision: 1,
    approved: true,
    inviteDecision: 'send-invites',
    inviteApproved: true,
    approvedAttendees: ['wang@example.test'], // missing li@example.test
  })
  assert.equal(mismatchInvite.status, 'needs-invite-decision')
  assert.equal(savedFiles.length, 0)

  // Native mode with send-invites (no native inviteSender) refuses silent EventKit drop -> suggests .ics
  const nativeInvite = await session.request({
    action: 'commit',
    mode: 'native',
    revision: 1,
    approved: true,
    inviteDecision: 'send-invites',
    inviteApproved: true,
    approvedAttendees: ['wang@example.test', 'li@example.test'],
  })
  assert.equal(nativeInvite.status, 'invite-requires-ics')
  assert.equal(provider.created.length, 0)

  // Same-name calendar ambiguity via calendarName='Work' without calendarId -> blocked
  const p2 = await session.request({ action: 'update', patch: { calendarName: 'Work' } })
  assert.equal(p2.revision, 2)
  // Stale revision 1 is now rejected!
  await assert.rejects(
    session.request({ action: 'commit', mode: 'native', revision: 1, approved: true, inviteDecision: 'omit-invites' }),
    (err) => err.code === 'STALE_REVISION',
  )
  const ambig = await session.request({
    action: 'commit',
    mode: 'native',
    revision: 2,
    approved: true,
    inviteDecision: 'omit-invites',
  })
  assert.equal(ambig.status, 'needs-calendar-choice')
  assert.equal(ambig.matches.length, 2)
  assert.equal(provider.created.length, 0)

  // Disambiguate calendar by ID, commit locally with omit-invites -> creates ONCE without attendees
  const p3 = await session.request({ action: 'update', patch: { calendarId: 'cal-icloud-work' } })
  const created = await session.request({
    action: 'commit',
    mode: 'native',
    revision: p3.revision,
    approved: true,
    inviteDecision: 'omit-invites',
    requestKey: 'req-001',
  })
  assert.equal(created.status, 'created')
  assert.equal(created.invitesOmitted, true)
  assert.equal(provider.created.length, 1)
  assert.deepEqual(provider.created[0].draft.attendees, [])
  assert.equal(provider.created[0].calendarId, 'cal-icloud-work')

  // Replaying same revision is rejected (one-shot)
  await assert.rejects(
    session.request({
      action: 'commit',
      mode: 'native',
      revision: p3.revision,
      approved: true,
      inviteDecision: 'omit-invites',
    }),
    (err) => err.code === 'ALREADY_COMMITTED',
  )

  // Fresh revision with identical fingerprint or same requestKey -> detected as duplicate, no write!
  const p4 = await session.request({ action: 'update', patch: { notes: 're-checked' } })
  const dupKey = await session.request({
    action: 'commit',
    mode: 'native',
    revision: p4.revision,
    approved: true,
    inviteDecision: 'omit-invites',
    requestKey: 'req-001',
  })
  assert.equal(dupKey.status, 'duplicate')
  assert.equal(dupKey.source, 'request-key')
  assert.equal(provider.created.length, 1)

  const dupFp = await session.request({
    action: 'commit',
    mode: 'native',
    revision: p4.revision,
    approved: true,
    inviteDecision: 'omit-invites',
  })
  assert.equal(dupFp.status, 'duplicate')
  assert.equal(dupFp.source, 'session')
  assert.equal(provider.created.length, 1)

  // Explicit duplicate override creates intentionally
  const forced = await session.request({
    action: 'commit',
    mode: 'native',
    revision: p4.revision,
    approved: true,
    inviteDecision: 'omit-invites',
    duplicateDecision: 'create-duplicate',
  })
  assert.equal(forced.status, 'created')
  assert.equal(provider.created.length, 2)

  // Separate .ics invite export with exact attendee approval succeeds cleanly
  const p5 = await session.request({ action: 'update', patch: { title: '模型评测进度同步会（邀请版）' } })
  const savedInvite = await session.request({
    action: 'commit',
    mode: 'ics',
    revision: p5.revision,
    approved: true,
    inviteDecision: 'send-invites',
    inviteApproved: true,
    approvedAttendees: ['wang@example.test', 'li@example.test'],
  })
  assert.equal(savedInvite.status, 'saved')
  assert.equal(savedInvite.includeAttendees, true)
  assert.match(savedInvite.ics, /METHOD:REQUEST/)
  assert.equal(savedFiles.length, 1)
})

test('provider-side existing duplicate pauses before native write', async () => {
  const provider = createMockProvider({
    duplicates: [{ id: 'existing-1', title: 'Standup', calendarId: 'cal-exchange-work' }],
  })
  const session = createCalendarSession({
    platform: 'darwin',
    provider,
    now: () => new Date('2026-05-10T02:00:00Z'),
    timeZone: 'UTC',
  })
  const p = await session.request({ action: 'extract', text: '2026-05-12 09:00-09:30 Standup' })
  const res = await session.request({ action: 'commit', mode: 'native', revision: p.revision, approved: true })
  assert.equal(res.status, 'duplicate')
  assert.equal(res.source, 'calendar')
  assert.equal(provider.created.length, 0)
})

test('stop / cancel / revoked allowed() blocks in-flight and subsequent writes', async () => {
  let allow = true
  const provider = createMockProvider({ delayMs: 40 })
  const session = createCalendarSession({
    platform: 'darwin',
    allowed: () => allow,
    provider,
    now: () => new Date('2026-05-10T02:00:00Z'),
    timeZone: 'UTC',
  })
  const p = await session.request({ action: 'extract', text: '2026-05-12 09:00-10:00 Planning' })
  const pending = session.request({ action: 'commit', mode: 'native', revision: p.revision, approved: true })
  session.cancel('esc')
  await assert.rejects(pending, (err) => err.code === 'CANCELLED')
  assert.equal(provider.created.length, 0)

  // Session with allowed() flipped to false cannot proceed
  const session2 = createCalendarSession({
    platform: 'darwin',
    allowed: () => allow,
    provider,
  })
  const p2 = await session2.request({ action: 'extract', text: '2026-05-12 10:00-11:00 Review' })
  allow = false
  await assert.rejects(
    session2.request({ action: 'commit', mode: 'native', revision: p2.revision, approved: true }),
    (err) => err.code === 'CANCELLED',
  )
  assert.equal(provider.created.length, 0)
})

test('authorization denial never writes natively and falls back cleanly to .ics Save As', async () => {
  const provider = createMockProvider({ eventAuth: 'not-determined', grantOnRequest: false })
  const saved = []
  const session = createCalendarSession({
    platform: 'darwin',
    provider,
    saveFile: async (payload) => {
      saved.push(payload)
      return { canceled: false, filePath: '/tmp/fallback.ics' }
    },
    now: () => new Date('2026-05-10T02:00:00Z'),
    timeZone: 'UTC',
  })

  const p = await session.request({ action: 'extract', text: '2026-05-12 14:00-15:00 Design critique' })
  // Extraction must NOT trigger macOS authorization prompts
  assert.equal(provider.calls.length, 0)

  // Authorize without explicitUserConsent is rejected
  await assert.rejects(
    session.request({ action: 'authorize', kind: 'event' }),
    (err) => err.code === 'EXPLICIT_CONSENT_REQUIRED',
  )

  // Explicit user authorize denied -> returns fallback: 'ics'
  const authRes = await session.request({ action: 'authorize', kind: 'event', explicitUserConsent: true })
  assert.equal(authRes.authorized, false)
  assert.equal(authRes.permission, 'denied')
  assert.equal(authRes.fallback, 'ics')

  // Attempting native commit while denied returns permission-denied and writes nothing
  const nativeRes = await session.request({ action: 'commit', mode: 'native', revision: p.revision, approved: true })
  assert.equal(nativeRes.status, 'permission-denied')
  assert.equal(nativeRes.fallback, 'ics')
  assert.equal(provider.created.length, 0)

  // Cross-platform .ics Save As works immediately on the same draft
  const icsRes = await session.request({ action: 'commit', mode: 'ics', revision: p.revision, approved: true })
  assert.equal(icsRes.status, 'saved')
  assert.equal(icsRes.filePath, '/tmp/fallback.ics')
  assert.equal(saved.length, 1)
  assert.match(saved[0].content, /BEGIN:VEVENT/)
})

test('createIcsSaveHandler writes only after explicit Save dialog confirmation', async () => {
  const writes = []
  const handler = createIcsSaveHandler({
    win: {},
    dialog: {
      showSaveDialog: async () => ({ canceled: false, filePath: '/tmp/test-event.ics' }),
    },
    write: async (path, content) => {
      writes.push({ path, content })
    },
  })
  const res = await handler({ defaultPath: 'test-event.ics', content: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n' })
  assert.deepEqual(res, { canceled: false, filePath: '/tmp/test-event.ics' })
  assert.equal(writes.length, 1)

  const cancelHandler = createIcsSaveHandler({
    win: {},
    dialog: { showSaveDialog: async () => ({ canceled: true }) },
    write: () => assert.fail('Must not write when cancelled'),
  })
  assert.deepEqual(await cancelHandler({ defaultPath: 'a.ics', content: 'x' }), { canceled: true })
})

test('macOS EventKit adapter maps auth codes, passes JSON argv safely, and refuses attendees', async () => {
  assert.equal(mapAuthStatus(0), 'not-determined')
  assert.equal(mapAuthStatus(1), 'restricted')
  assert.equal(mapAuthStatus(2), 'denied')
  assert.equal(mapAuthStatus(3), 'full-access')
  assert.equal(mapAuthStatus(4), 'write-only')

  const invocations = []
  const adapter = createMacCalendarProvider({
    platform: 'darwin',
    run: async (bin, args) => {
      assert.equal(bin, '/usr/bin/osascript')
      assert.equal(args[0], '-l')
      assert.equal(args[1], 'JavaScript')
      const payload = JSON.parse(args[4])
      invocations.push(payload)
      if (payload.op === 'status') return { stdout: JSON.stringify({ event: 3, reminder: 3 }) }
      if (payload.op === 'listCalendars') return { stdout: JSON.stringify({ calendars: sameNameCals }) }
      if (payload.op === 'createEntry') {
        return {
          stdout: JSON.stringify({
            ok: true,
            id: 'ek-123',
            calendarId: payload.calendarId,
            calendarName: 'Work',
            source: 'iCloud',
            kind: payload.kind,
          }),
        }
      }
      return { stdout: JSON.stringify({ duplicates: [] }) }
    },
  })

  const status = await adapter.authorizationStatus()
  assert.deepEqual(status, { available: true, event: 'full-access', reminder: 'full-access' })

  const draftWithAttendee = normalizeCalendarDraft({
    title: 'Sync',
    startDate: '2026-05-12',
    startTime: '10:00',
    endDate: '2026-05-12',
    endTime: '11:00',
    timeZone: 'UTC',
    attendees: ['bob@example.test'],
  })
  await assert.rejects(adapter.createEntry(draftWithAttendee), (err) => err.code === 'INVITE_SEPARATE_REQUIRED')

  const cleanDraft = normalizeCalendarDraft({
    title: 'Local Focus',
    startDate: '2026-05-12',
    startTime: '10:00',
    endDate: '2026-05-12',
    endTime: '11:00',
    timeZone: 'America/New_York',
    calendarId: 'cal-icloud-work',
  })
  const created = await adapter.createEntry(cleanDraft)
  assert.equal(created.id, 'ek-123')
  assert.equal(invocations.at(-1).op, 'createEntry')
  assert.equal(invocations.at(-1).calendarId, 'cal-icloud-work')
  assert.equal(invocations.at(-1).timeZone, 'America/New_York')
  assert.ok(draftFingerprint(cleanDraft).includes('cal-icloud-work'))
})

test('mountCalendarPreview renders editable controls, disambiguates calendars, handles Escape, and disposes cleanly', async () => {
  // Minimal headless DOM stub for browser-free node:test verification
  function makeNode(tag, doc) {
    const node = {
      tagName: tag.toUpperCase(),
      ownerDocument: doc,
      children: [],
      attributes: {},
      listeners: new Map(),
      className: '',
      value: '',
      checked: false,
      disabled: false,
      selected: false,
      _text: '',
      parentNode: null,
      setAttribute(k, v) {
        this.attributes[k] = String(v)
      },
      getAttribute(k) {
        return this.attributes[k] ?? null
      },
      appendChild(child) {
        child.parentNode = this
        this.children.push(child)
        return child
      },
      remove() {
        if (!this.parentNode) return
        const idx = this.parentNode.children.indexOf(this)
        if (idx >= 0) this.parentNode.children.splice(idx, 1)
        this.parentNode = null
      },
      addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set())
        this.listeners.get(type).add(fn)
      },
      removeEventListener(type, fn) {
        this.listeners.get(type)?.delete(fn)
      },
      dispatch(type, event = {}) {
        for (const fn of [...(this.listeners.get(type) || [])]) fn(event)
      },
      find(pred) {
        if (pred(this)) return this
        for (const c of this.children) {
          const hit = c.find(pred)
          if (hit) return hit
        }
        return null
      },
      get textContent() {
        return this._text || this.children.map((c) => c.textContent).join('')
      },
      set textContent(v) {
        this._text = String(v)
        this.children = []
      },
      set innerHTML(v) {
        if (v === '') {
          this.children = []
          this._text = ''
        }
      },
    }
    return node
  }

  const doc = {
    documentElement: { lang: 'zh-CN' },
    head: null,
    createElement(tag) {
      return makeNode(tag, doc)
    },
    getElementById() {
      return null
    },
  }
  doc.head = makeNode('head', doc)
  const root = makeNode('div', doc)

  const provider = createMockProvider()
  const session = createCalendarSession({
    platform: 'darwin',
    provider,
    saveFile: async (p) => ({ canceled: false, filePath: '/tmp/' + p.defaultPath }),
    now: () => new Date('2026-05-10T02:00:00Z'),
    timeZone: 'Asia/Shanghai',
  })

  const completed = []
  const cancelled = []
  const ui = mountCalendarPreview(root, {
    lang: 'zh-CN',
    call: (op, data) => {
      assert.equal(op, 'calendar')
      return session.request(data)
    },
    onComplete: (res) => completed.push(res),
    onCancel: (reason) => cancelled.push(reason),
  })

  await ui.load({ text: cnFixtures.chineseMeeting.text })
  const state = ui.getState()
  assert.equal(state.draft.title.includes('模型评测进度同步会'), true)
  assert.equal(state.calendars.length, 3)

  // Verify calendar selector displays disambiguated same-name labels
  const calSelect = root.find((n) => n.getAttribute('data-field') === 'calendarId')
  assert.ok(calSelect)
  assert.ok(calSelect.children.some((opt) => opt.textContent === 'Work (iCloud)'))
  assert.ok(calSelect.children.some((opt) => opt.textContent === 'Work (Exchange)'))

  // Select iCloud Work calendar and commit locally (omit-invites default)
  calSelect.value = 'cal-icloud-work'
  calSelect.dispatch('change')
  await new Promise((r) => setTimeout(r, 10))
  const commitRes = await ui.commit('native')
  assert.equal(commitRes.status, 'created')
  assert.equal(completed.length, 1)

  // Escape key cancels cleanly
  const section = root.children[0]
  section.dispatch('keydown', { key: 'Escape' })
  await new Promise((r) => setTimeout(r, 10))
  assert.deepEqual(cancelled, ['escape'])

  // Dispose removes container cleanly
  ui.dispose()
  assert.equal(root.children.length, 0)
})

test('non-macOS platforms fall back cleanly to .ics preview and Save As without native calls', async () => {
  const saved = []
  const session = createCalendarSession({
    platform: 'win32',
    saveFile: async (payload) => {
      saved.push(payload)
      return { canceled: false, filePath: 'C:\\Users\\test\\schedule.ics' }
    },
    now: () => new Date('2026-05-10T02:00:00Z'),
    timeZone: 'Asia/Shanghai',
  })
  const st = await session.request({ action: 'status', kind: 'event' })
  assert.equal(st.nativeAvailable, false)
  assert.equal(st.fallback, 'ics')

  const p = await session.request({ action: 'extract', text: cnFixtures.chineseReminder.text })
  assert.equal(p.draft.kind, 'reminder')
  assert.match(p.ics, /BEGIN:VTODO/)

  const nativeAttempt = await session.request({ action: 'commit', mode: 'native', revision: p.revision, approved: true })
  assert.equal(nativeAttempt.status, 'fallback-ics')

  const icsRes = await session.request({ action: 'commit', mode: 'ics', revision: p.revision, approved: true })
  assert.equal(icsRes.status, 'saved')
  assert.equal(saved.length, 1)
  assert.match(saved[0].content, /BEGIN:VTODO/)
})

const chromiumPath = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].find((path) => path && existsSync(path))

test(
  'editing the preview keeps focus, and the first click on Save uses the edit',
  { skip: !chromiumPath ? 'No local Chromium binary found' : false },
  async (t) => {
    const { chromium } = await import('playwright-core')
    const browser = await chromium.launch({ executablePath: chromiumPath })
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'en-US' })
    const saved = []
    const session = createCalendarSession({
      platform: 'linux',
      provider: { available: false },
      saveFile: async (payload) => {
        saved.push(payload.draft)
        return { canceled: false, filePath: 'x.ics' }
      },
      now: () => new Date('2026-05-10T02:00:00Z'),
      timeZone: 'UTC',
    })
    let delay = 40
    let failing = false
    await page.exposeFunction('calendarCall', async (data) => {
      await new Promise((resolve) => setTimeout(resolve, delay))
      if (failing && data.action === 'update') {
        failing = false
        throw new Error('Update failed')
      }
      return session.request(data)
    })
    await page.setContent('<body></body>')
    const source = readFileSync(join(here, '../ui/calendar-preview.mjs'), 'utf8')
    await page.addScriptTag({
      type: 'module',
      content: `${source}\nopenCalendarPreview((op, data) => window.calendarCall(data), { selection: 'Sync tomorrow 10:00 - 11:00' })`,
    })
    const field = (name) => page.locator(`[data-field="${name}"]`)
    const focused = () => page.evaluate(() => document.activeElement?.dataset?.field || document.activeElement?.tagName)
    const settle = () => page.waitForTimeout(200)
    await field('title').waitFor()
    await settle()

    await field('title').fill('New title')
    await page.keyboard.press('Tab')
    await settle()
    assert.equal(await focused(), 'startDate')

    // One key at a time; 06/06 reads the same in day-first and month-first locales.
    for (const key of '06062027') {
      await page.keyboard.type(key)
      await page.waitForTimeout(60)
      assert.equal(await focused(), 'startDate', `focus after typing ${key}`)
    }
    await settle()
    assert.equal(await field('startDate').inputValue(), '2027-06-06')
    await field('endDate').fill('2027-06-06')
    await settle()

    await field('location').fill('Room 9')
    await page.locator('[data-action="commit-ics"]').click({ delay: 150 })
    await settle()
    assert.equal(saved.length, 1)
    assert.deepEqual(
      [saved[0].title, saved[0].location, saved[0].startDate, saved[0].endDate],
      ['New title', 'Room 9', '2027-06-06', '2027-06-06'],
    )

    // The answers now arrive after the next field was cleared, and after the click.
    delay = 300
    await field('title').fill('Slow title')
    await field('location').focus()
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.press('Delete')
    await page.waitForTimeout(400)
    assert.equal(await field('location').inputValue(), '')
    await page.locator('[data-action="commit-ics"]').click()
    await page.waitForTimeout(1200)
    assert.equal(saved.length, 2)
    assert.deepEqual([saved[1].title, saved[1].location || ''], ['Slow title', ''])

    // An edit made while Save waits for the previous one is saved too.
    await field('title').fill('Waiting')
    await page.locator('[data-action="commit-ics"]').click()
    await field('location').fill('Late room')
    await page.waitForTimeout(1500)
    assert.equal(saved.length, 3)
    assert.deepEqual([saved[2].title, saved[2].location], ['Waiting', 'Late room'])

    // A cleared date is reported and not replaced by the old one.
    await field('startDate').fill('')
    await page.locator('[data-action="commit-ics"]').click()
    await page.waitForTimeout(400)
    assert.equal(saved.length, 3)
    assert.match(await page.locator('[data-testid="errors"]').textContent(), /incomplete/)
    // Deliberately re-entering the previous date resolves the rejection too.
    await field('startDate').fill('2027-06-05')
    await field('startDate').fill('2027-06-06')
    await field('location').focus()
    await page.locator('[data-testid="errors"]').waitFor({ state: 'hidden' })

    // A later edit does not hide one that failed.
    failing = true
    await field('title').fill('Lost title')
    await field('location').fill('Room 10')
    await page.locator('[data-action="commit-ics"]').click()
    await page.waitForTimeout(1200)
    assert.equal(saved.length, 3)
    assert.match(await page.locator('[data-testid="errors"]').textContent(), /Update failed/)
    await field('title').fill('New title')
    await field('location').focus()
    await page.waitForTimeout(400)
    delay = 40

    await field('allDay').check()
    await settle()
    assert.equal(await field('startTime').count(), 0)
    await field('allDay').uncheck()
    await settle()
    assert.equal(await field('startTime').count(), 1)

    await field('timeZone').fill('Nowhere/City')
    await page.locator('[data-action="commit-ics"]').click({ delay: 150 })
    await settle()
    assert.match(await page.locator('[data-testid="errors"]').textContent(), /Invalid time zone/)
    assert.equal(saved.length, 3, 'an edit that leaves errors is not saved')
    await field('timeZone').fill('Europe/Paris')
    await field('title').focus()
    await settle()
    assert.equal(await page.locator('[data-testid="errors"]').count(), 0)

    await field('attendees').fill('a@example.test')
    await field('title').focus()
    await settle()
    await field('inviteDecision').selectOption('send-invites')
    await field('inviteApproved').check()
    await field('attendees').fill('b@example.test')
    await page.locator('[data-action="commit-ics"]').click({ delay: 150 })
    await settle()
    assert.equal(saved.length, 3, 'a changed attendee list needs a new confirmation')
    assert.equal(await field('inviteApproved').isChecked(), false)

    // Changing the kind also checks the calendar status; typing meanwhile is kept.
    await field('kind').selectOption('reminder')
    await field('title').press('End')
    await page.keyboard.type(' 2', { delay: 60 })
    await settle()
    assert.equal(await field('title').inputValue(), 'New title 2')
  },
)

test('date-only reminders can change to timed reminders in the calendar session', async () => {
  for (const initial of ['Submit report tomorrow', 'Submit report tomorrow at 09:00']) {
    const saved = []
    const session = createCalendarSession({
      platform: 'linux', provider: { available: false }, timeZone: 'UTC',
      now: () => new Date('2026-12-27T16:00:00Z'),
      saveFile: async (payload) => { saved.push(payload); return { canceled: false, filePath: 'memory-only.ics' } },
    })
    let p = await session.request({ action: 'extract', text: initial, defaultKind: 'reminder' })
    if (!p.draft.allDay) p = await session.request({ action: 'update', patch: { allDay: true } })
    assert.equal(p.draft.allDay, true)
    assert.match(p.ics, /DUE;VALUE=DATE:20261228/)
    p = await session.request({ action: 'update', patch: { allDay: false } })
    assert.equal(p.draft.allDay, false)
    assert.ok(p.draft.errors.some(e => e.code === 'INVALID_TIME'))
    assert.equal(p.ics, '')
    await assert.rejects(session.request({ action: 'commit', mode: 'ics', revision: p.revision, approved: true }), { code: 'VALIDATION_ERROR' })
    p = await session.request({ action: 'update', patch: { title: 'New report title' } })
    assert.equal(p.draft.allDay, false)
    assert.ok(p.draft.errors.length)
    p = await session.request({ action: 'update', patch: { dueTime: '16:45' } })
    assert.equal(p.draft.allDay, false)
    assert.deepEqual(p.draft.errors, [])
    assert.match(p.ics, /DUE:20261228T164500Z/)
    p = await session.request({ action: 'update', patch: { dueTime: '' } })
    assert.ok(p.draft.errors.some(e => e.code === 'INVALID_TIME'))
    p = await session.request({ action: 'update', patch: { dueTime: '16:45' } })
    const receipt = await session.request({ action: 'commit', mode: 'ics', revision: p.revision, approved: true })
    assert.match(receipt.ics, /DUE:20261228T164500Z/)
    assert.equal(saved.length, 1)
  }
  // Omitted allDay remains backward-compatible with a date-only input.
  const legacy = normalizeCalendarDraft({ kind: 'reminder', title: 'Report', dueDate: '2026-12-28', timeZone: 'UTC' })
  assert.equal(legacy.allDay, true)
  assert.deepEqual(legacy.errors, [])
})

test('calendar preview can enter a clock after toggling a reminder off all-day', {
  skip: !chromiumPath ? 'No local Chromium binary found' : false,
}, async (t) => {
  const { chromium } = await import('playwright-core')
  const browser = await chromium.launch({ executablePath: chromiumPath })
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'en-US' })
  await page.route('**/*', route => route.abort())
  const saved = []
  const session = createCalendarSession({
    platform: 'linux', provider: { available: false }, timeZone: 'UTC',
    now: () => new Date('2026-12-27T16:00:00Z'),
    saveFile: async payload => { saved.push(payload); return { canceled: false, filePath: 'memory-only.ics' } },
  })
  await page.exposeFunction('calendarCall', data => session.request(data))
  await page.setContent('<body></body>')
  const source = readFileSync(join(here, '../ui/calendar-preview.mjs'), 'utf8')
  await page.addScriptTag({
    type: 'module',
    content: source + '\nwindow.preview = openCalendarPreview((op, data) => window.calendarCall(data), { text: "Submit report tomorrow", defaultKind: "reminder" })',
  })
  const field = name => page.locator('[data-field="' + name + '"]')
  const button = page.locator('[data-action="commit-ics"]')
  await field('allDay').waitFor()
  await page.waitForFunction(() => window.preview.getState().statusInfo, undefined, { timeout: 5000 })
  assert.equal(await field('allDay').isChecked(), true)
  await field('allDay').uncheck()
  await page.waitForFunction(() => window.preview.getState().revision >= 2, undefined, { timeout: 5000 })
  await field('dueTime').waitFor({ timeout: 5000 })
  assert.equal(await field('allDay').isChecked(), false)
  assert.equal(await field('dueTime').count(), 1)
  assert.equal(await button.isDisabled(), true)
  await field('dueTime').fill('16:45')
  await field('title').focus()
  await page.waitForFunction(() => !document.querySelector('[data-action="commit-ics"]').disabled)
  await button.click()
  await page.locator('[data-testid="notice"]').waitFor({ state: 'visible' })
  assert.equal(saved.length, 1)
  assert.match(saved[0].content, /DUE:20261228T164500Z/)
})

test('legacy reminder inputs retain the startTime alias when allDay is omitted', () => {
  const base = { kind: 'reminder', title: 'Report', dueDate: '2026-12-28', timeZone: 'UTC', startTime: '16:30' }
  for (const dueTime of [null, '', undefined]) {
    const draft = normalizeCalendarDraft({ ...base, dueTime })
    assert.equal(draft.allDay, false)
    assert.equal(draft.dueTime, '16:30')
    assert.equal(draft.dueIso, '2026-12-28T16:30:00.000Z')
    assert.deepEqual(draft.errors, [])
  }
  const draft = normalizeCalendarDraft({ ...base, allDay: false, dueTime: '' })
  assert.equal(draft.allDay, false)
  assert.ok(draft.errors.some(e => e.code === 'INVALID_TIME'))
})

test('correcting a rejected date before Save uses the corrected date on the first click', {
  skip: !chromiumPath ? 'No local Chromium binary found' : false,
}, async (t) => {
  const { chromium } = await import('playwright-core')
  const browser = await chromium.launch({ executablePath: chromiumPath })
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'en-US' })
  const saved = []
  const session = createCalendarSession({
    platform: 'linux',
    provider: { available: false },
    saveFile: async (payload) => {
      saved.push(payload.draft)
      return { canceled: false, filePath: 'x.ics' }
    },
    now: () => new Date('2026-05-10T02:00:00Z'),
    timeZone: 'UTC',
  })
  await page.exposeFunction('calendarCall', (data) => session.request(data))
  await page.setContent('<body></body>')
  const source = readFileSync(join(here, '../ui/calendar-preview.mjs'), 'utf8')
  await page.addScriptTag({
    type: 'module',
    content: `${source}\nopenCalendarPreview((op, data) => window.calendarCall(data), { selection: 'Sync tomorrow 10:00 - 11:00' })`,
  })
  const field = (name) => page.locator(`[data-field="${name}"]`)
  const errors = page.locator('[data-testid="errors"]')
  await field('startDate').waitFor()

  // Blurring an incomplete date rejects it, but fixing that field resolves the error.
  await field('startDate').fill('')
  await field('location').focus()
  await errors.waitFor({ state: 'visible' })
  assert.match(await errors.textContent(), /incomplete/)
  assert.equal(await field('startDate').inputValue(), '2026-05-11')

  await field('startDate').fill('2026-05-10')
  await field('location').focus()
  await errors.waitFor({ state: 'hidden', timeout: 5000 })
  assert.equal(await field('startDate').inputValue(), '2026-05-10')
  await page.locator('[data-action="commit-ics"]').click()
  await page.locator('[data-testid="notice"]').waitFor({ state: 'visible', timeout: 5000 })
  assert.equal(saved.length, 1, 'the corrected date must save on the first click')
  assert.equal(saved[0].startDate, '2026-05-10')
  assert.equal(await errors.count(), 0)
})

test('a confirmation covers only the attendees on screen', { skip: !chromiumPath ? 'No local Chromium binary found' : false }, async (t) => {
  const { chromium } = await import('playwright-core')
  const browser = await chromium.launch({ executablePath: chromiumPath })
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'en-US' })
  const commits = []
  const drafts = ['a', 'b'].map((name) => ({
    kind: 'event', title: name, startDate: '2027-06-06', endDate: '2027-06-06', startTime: '10:00', endTime: '11:00',
    timeZone: 'UTC', attendees: [{ email: `${name}@example.test` }], warnings: [], errors: [],
  }))
  let answer
  await page.exposeFunction('calendarCall', async (data) => {
    if (data.action === 'status') return { calendars: [] }
    if (data.action === 'commit') return commits.push(data), { status: 'cancelled' }
    if (data.action === 'update') await new Promise((resolve) => { answer = resolve })
    const activeIndex = data.activeIndex ?? 0
    return { revision: 1, activeIndex, drafts, draft: drafts[activeIndex], ics: '' }
  })
  await page.setContent('<body></body>')
  const source = readFileSync(join(here, '../ui/calendar-preview.mjs'), 'utf8')
  await page.addScriptTag({
    type: 'module',
    content: `${source}\nopenCalendarPreview((op, data) => window.calendarCall(data), {})`,
  })
  const field = (name) => page.locator(`[data-field="${name}"]`)
  const settle = () => page.waitForTimeout(150)
  await field('inviteDecision').selectOption('send-invites')
  const box = await field('inviteApproved').boundingBox()
  await field('activeIndex').selectOption('1')
  await settle()
  assert.equal(await field('title').isDisabled(), true, 'the form belongs to the previous candidate')

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  answer()
  await settle()
  await page.mouse.up()
  await settle()
  assert.equal(await field('attendees').inputValue(), 'b@example.test')
  assert.equal(await field('inviteApproved').isChecked(), false)
  assert.equal(await page.locator('[data-action="commit-ics"]').isDisabled(), true)
  assert.deepEqual(commits, [])
})

test('an edit and Save during the initial native status check wait for that check', {
  skip: !chromiumPath ? 'No local Chromium binary found' : false,
}, async (t) => {
  const { chromium } = await import('playwright-core')
  const browser = await chromium.launch({ executablePath: chromiumPath })
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'en-US' })
  const saved = []
  const calls = []
  let releaseStatus
  let markStatusStarted
  const statusGate = new Promise((resolve) => { releaseStatus = resolve })
  const statusStarted = new Promise((resolve) => { markStatusStarted = resolve })
  const provider = createMockProvider()
  const authorizationStatus = provider.authorizationStatus.bind(provider)
  provider.authorizationStatus = async (...args) => {
    markStatusStarted()
    await statusGate
    return authorizationStatus(...args)
  }
  const session = createCalendarSession({
    platform: 'darwin',
    provider,
    saveFile: async (payload) => {
      saved.push(payload.draft)
      return { canceled: false, filePath: 'fixture.ics' }
    },
    now: () => new Date('2026-05-10T02:00:00Z'),
    timeZone: 'UTC',
  })
  await page.exposeFunction('calendarCall', async (data) => {
    calls.push(data.action)
    return session.request(data)
  })
  await page.setContent('<body></body>')
  const source = readFileSync(join(here, '../ui/calendar-preview.mjs'), 'utf8')
  await page.addScriptTag({
    type: 'module',
    content: source + '\nwindow.preview = openCalendarPreview((op, data) => window.calendarCall(data), { selection: "Meeting tomorrow 10:00 - 11:00" })',
  })
  await statusStarted
  const title = page.locator('[data-field="title"]')
  const location = page.locator('[data-field="location"]')
  let callsBeforeStatusCompleted
  try {
    assert.equal(await title.isDisabled(), false, 'typing should be possible while status is pending')
    await title.fill('Edited during native status')
    await location.focus()
    await page.locator('[data-action="commit-ics"]').click()
    await page.waitForTimeout(100)
    callsBeforeStatusCompleted = [...calls]
  } finally {
    releaseStatus()
  }
  await page.waitForFunction(() => {
    const state = window.preview.getState()
    return Boolean(state.notice || state.error)
  }, null, { timeout: 5000 })
  assert.deepEqual(callsBeforeStatusCompleted, ['extract', 'status'], 'the edit and Save must not race the status request')
  assert.equal(await page.evaluate(() => window.preview.getState().error), '')
  assert.equal(saved.length, 1, 'first Save must not lose the typed edit')
  assert.equal(saved[0].title, 'Edited during native status')
  assert.deepEqual(calls, ['extract', 'status', 'update', 'commit'])
  assert.deepEqual(provider.created, [], 'no native event may be created by the fixture')
})

async function mountPreviewInChromium(t, input, holdUpdate = null) {
  const { chromium } = await import('playwright-core')
  const browser = await chromium.launch({ executablePath: chromiumPath })
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'en-US' })
  const saved = []
  const session = createCalendarSession({
    platform: 'linux',
    provider: { available: false },
    saveFile: async (payload) => {
      saved.push(payload.draft)
      return { canceled: false, filePath: 'x.ics' }
    },
    now: () => new Date('2026-05-10T02:00:00Z'),
    timeZone: 'UTC',
  })
  await page.exposeFunction('calendarCall', async (data) => {
    if (data.action === 'update' && holdUpdate) await holdUpdate(data)
    return session.request(data)
  })
  await page.setContent('<body></body>')
  const source = readFileSync(join(here, '../ui/calendar-preview.mjs'), 'utf8')
  await page.addScriptTag({
    type: 'module',
    content: source + '\nopenCalendarPreview((op, data) => window.calendarCall(data), ' + JSON.stringify(input) + ')',
  })
  const field = (name) => page.locator('[data-field="' + name + '"]')
  await field('title').waitFor()
  return { page, field, saved, save: page.locator('[data-action="commit-ics"]'), errors: page.locator('[data-testid="errors"]') }
}

test('switching a candidate during a delayed edit cannot alter or save the next candidate', {
  skip: !chromiumPath ? 'No local Chromium binary found' : false,
}, async (t) => {
  let releaseUpdate
  let markStarted
  const started = new Promise((resolve) => { markStarted = resolve })
  const gate = new Promise((resolve) => { releaseUpdate = resolve })
  const { page, field, save, saved } = await mountPreviewInChromium(t, {
    html: '<h1>Schedule</h1><article><h2>First</h2><time>Tomorrow 10:00 - 11:00</time><small>First room</small></article>'
      + '<article><h2>Second</h2><time>Tomorrow 12:00 - 13:00</time><small>Second room</small></article>',
  }, async (data) => {
    if (data.patch?.title === 'Edited first') {
      markStarted()
      await gate
    }
  })

  await field('title').fill('Edited first')
  await save.click()
  await started
  await field('activeIndex').selectOption('1')
  // This is still the old candidate until the queued update and selection complete.
  const wasLocked = await page.locator('[data-field]').evaluateAll((fields) => fields.every((field) => field.disabled))
  if (!wasLocked) {
    await field('location').fill('First candidate only')
    await field('title').focus()
  }
  releaseUpdate()
  await page.waitForFunction(() => document.querySelector('[data-field="title"]')?.value.includes('Second'))
  await page.waitForTimeout(350)
  assert.equal(saved.length, 0, 'a Save on the first draft must not save the second')
  assert.equal(wasLocked, true, 'the old form must stop accepting edits immediately')
  assert.equal(await field('location').inputValue(), 'Second room')

  // A rejection on the first candidate must not leak into the second or disappear.
  const errors = page.locator('[data-testid="errors"]')
  await field('activeIndex').selectOption('0')
  await page.waitForFunction(() => document.querySelector('[data-field="title"]')?.value === 'Edited first')
  await field('startDate').fill('')
  await field('location').focus()
  await errors.waitFor()
  await field('activeIndex').selectOption('1')
  await errors.waitFor({ state: 'hidden' })
  await save.click()
  await page.locator('[data-testid="notice"]').waitFor()
  assert.equal(saved.length, 1)
  assert.equal(saved[0].location, 'Second room')
  assert.match(saved[0].title, /Second/)
  await field('activeIndex').selectOption('0')
  await errors.waitFor()
  await save.click()
  await page.waitForTimeout(250)
  assert.equal(saved.length, 1, 'the first candidate still has its rejected date')
  await field('startDate').fill('2026-05-10')
  await field('location').focus()
  await errors.waitFor({ state: 'hidden' })
  await save.click()
  await page.waitForTimeout(250)
  assert.equal(saved.length, 2)
  assert.equal(saved[1].title, 'Edited first')
  assert.equal(saved[1].startDate, '2026-05-10')
})

test('an empty clock or rejected date cannot be saved by clicking again before repair', {
  skip: !chromiumPath ? 'No local Chromium binary found' : false,
}, async (t) => {
  const { page, field, save, errors, saved } = await mountPreviewInChromium(t, {
    selection: 'Sync tomorrow 10:00 - 11:00',
  })
  await field('startTime').fill('')
  await save.click()
  await page.waitForTimeout(250)
  assert.equal(saved.length, 0, 'clearing a clock must not silently substitute a default time')
  await errors.waitFor()
  assert.match(await errors.textContent(), /incomplete/)
  await save.click()
  await page.waitForTimeout(250)
  assert.equal(saved.length, 0, 'a repeated Save must not approve a rejected edit')
  await field('startTime').fill('10:30')
  await field('location').focus()
  await errors.waitFor({ state: 'hidden' })

  // Fixing one rejected field must not forget another, even across repeated Save clicks.
  await field('startDate').fill('')
  await field('endDate').fill('')
  await field('location').focus()
  await errors.waitFor()
  await field('startDate').fill('2026-05-10')
  await field('location').focus()
  await save.click()
  await save.click()
  await page.waitForTimeout(250)
  assert.equal(saved.length, 0, 'the unresolved end date still prevents Save')
  await field('endDate').fill('2026-05-10')
  await field('location').focus()
  await errors.waitFor({ state: 'hidden' })
  await save.click()
  await page.locator('[data-testid="notice"]').waitFor()
  assert.equal(saved.length, 1)
  assert.deepEqual([saved[0].startDate, saved[0].endDate, saved[0].startTime], ['2026-05-10', '2026-05-10', '10:30'])
})

test('editing the title preserves the UTC end of a duration across the autumn overlap', async () => {
  const { text, now, timeZone } = dstFixtures.fallBackCross
  const session = createCalendarSession({ platform: 'linux', provider: { available: false }, timeZone, now: () => new Date(now) })
  const before = await session.request({ action: 'extract', text })
  const edited = await session.request({ action: 'update', patch: { title: 'Updated backup' } })
  assert.equal(before.draft.endIso, '2026-11-01T06:30:00.000Z')
  assert.equal(edited.draft.endIso, before.draft.endIso)
  assert.equal(edited.draft.startIso, before.draft.startIso)
  assert.match(edited.ics, /DTEND:20261101T063000Z/)
  const earlier = await session.request({ action: 'update', patch: { endDstDisambiguation: 'earlier' } })
  assert.equal(earlier.draft.endIso, '2026-11-01T05:30:00.000Z')
  assert.equal(earlier.draft.startIso, before.draft.startIso)
})

test('repeated end times expose independent offset choices without changing the start', () => {
  for (const [timeZone, startDate, startTime, endTime, difference] of [
    ['America/New_York', '2026-11-01', '01:00', '01:30', 60],
    ['Europe/Berlin', '2026-10-25', '01:30', '02:30', 60],
    ['Australia/Lord_Howe', '2026-04-05', '01:00', '01:45', 30],
  ]) {
    const first = normalizeCalendarDraft({ title: 'Fixture', timeZone, startDate, startTime, endTime })
    assert.ok(first.warnings.some(w => w.code === 'dst-ambiguous' && /End time/.test(w.message)), timeZone)
    const second = normalizeCalendarDraft({ ...first, endDstDisambiguation: 'later' })
    assert.deepEqual(second.errors, [])
    assert.equal(second.startIso, first.startIso)
    assert.equal(Date.parse(second.endIso) - Date.parse(first.endIso), difference * 60000)
    assert.deepEqual(second.endDstAlternatives.map(a => a.iso), [first.endIso, second.endIso])
    const invalid = normalizeCalendarDraft({ ...second, timeZone: 'Not/AZone' })
    assert.equal(normalizeCalendarDraft({ ...invalid, timeZone }).endIso, second.endIso)
  }
})

test('exact and spring-forward end times do not acquire autumn offset choices', () => {
  const exact = normalizeCalendarDraft({
    title: 'Fixture', timeZone: 'America/Sao_Paulo', startDate: '2026-11-01', startTime: '00:30', endTime: '01:30',
  })
  assert.equal(exact.endIso, '2026-11-01T04:30:00.000Z')
  assert.equal(exact.endDstAlternatives, undefined)
  const gap = normalizeCalendarDraft({
    title: 'Fixture', timeZone: 'America/New_York', startDate: '2026-03-08', startTime: '01:00', endTime: '02:30',
  })
  assert.equal(gap.endTime, '03:30')
  assert.ok(gap.warnings.some(w => w.code === 'dst-gap'))
  assert.equal(gap.endDstAlternatives, undefined)
})

test('calendar preview can select the other end offset and save that occurrence', {
  skip: !chromiumPath ? 'No local Chromium binary found' : false,
}, async t => {
  const { page, field, saved, save } = await mountPreviewInChromium(t, { selection: dstFixtures.fallBackCross.text })
  assert.equal(await field('endDstDisambiguation').inputValue({ timeout: 3000 }), 'later')
  assert.equal(await field('dstDisambiguation').count(), 0)
  await field('endDstDisambiguation').selectOption('earlier')
  await save.click()
  await page.waitForFunction(() => document.querySelector('[data-testid="notice"]')?.textContent)
  assert.equal(saved[0].endIso, '2026-11-01T05:30:00.000Z')
})
