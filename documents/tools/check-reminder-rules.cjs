/*
  Holds the scheduled sender's date rules against the app's own.

  apps/quotations/api/remind.ts runs on a server with no bundler and keeps
  its own small copy of the reminder window, rather than reaching into the
  workspace package. A copy is a thing that drifts, so this compares the two
  across every shape of contract that matters — lapsed, ending today, inside
  the window, outside it, switched off, already told today, undated — and
  fails if they ever disagree.

      node documents/tools/check-reminder-rules.cjs

  The app's isRemindable is the original; the sender also refuses a contract
  already messaged about today, which the screen has no reason to care
  about, so that part is compared separately.
*/
const { execFileSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const root = path.resolve(__dirname, '../..')
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-'))

// the compiler is called through node, so this works the same on any shell
execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    'apps/quotations/api/remind.ts',
    'packages/shared/src/amc.ts',
    'packages/shared/src/pdf.ts',
    '--outDir', out,
    '--module', 'commonjs',
    '--target', 'es2020',
    '--skipLibCheck',
  ],
  { cwd: root, stdio: 'inherit' },
)

const sender = require(path.join(out, 'apps/quotations/api/remind.js'))
const app = require(path.join(out, 'packages/shared/src/amc.js'))
const appPdf = require(path.join(out, 'packages/shared/src/pdf.js'))

const today = new Date(2026, 11, 2) // 02.12.2026
const dotted = (d) => `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`
const inDays = (n) => dotted(new Date(2026, 11, 2 + n))

const cases = []
for (const n of [-400, -45, -21, -1, 0, 1, 6, 7, 8, 30, 200]) {
  for (const active of [true, false]) {
    cases.push({ label: `${n} days, ${active ? 'on' : 'off'}`, end: inDays(n), active })
  }
}
cases.push({ label: 'no end date', end: '', active: true })
cases.push({ label: 'nonsense date', end: '31.31.2026', active: true })

let bad = 0
for (const c of cases) {
  const mine = sender.shouldTell(
    { active: c.active, end_date: c.end, last_reminded_at: null },
    7,
    today,
  )
  const theirs = app.isRemindable(
    { active: c.active, endDate: c.end, lastRemindedAt: undefined },
    today,
  )
  if (mine !== theirs) {
    bad++
    console.log(`  DISAGREE  ${c.label.padEnd(18)} sender=${mine} app=${theirs}`)
  }
}

// the sender's extra rule: not twice in one day
const already = {
  active: true,
  end_date: inDays(3),
  last_reminded_at: new Date(2026, 11, 2, 9, 0).toISOString(),
}
const yesterday = { ...already, last_reminded_at: new Date(2026, 11, 1, 9, 0).toISOString() }
if (sender.shouldTell(already, 7, today) !== false) {
  bad++
  console.log('  DISAGREE  a contract already told today is told again')
}
if (sender.shouldTell(yesterday, 7, today) !== true) {
  bad++
  console.log('  DISAGREE  a contract told yesterday is not told today')
}
if (app.remindedToday({ lastRemindedAt: already.last_reminded_at }, today) !== true) {
  bad++
  console.log('  DISAGREE  the app and the sender read lastRemindedAt differently')
}

/*
  The other copied rule: turning a typed number into the digits WhatsApp
  wants. Getting this wrong sends a firm's private business to a stranger,
  so the two implementations are held against each other as well.
*/
const numbers = [
  '9994344413',
  '99943 44413',
  '+91 99943 44413',
  '919994344413',
  '09994344413',
  '044 2625 4411',
  '12345',
  '',
  'not a number',
  '+1 555 146 0716',
]
for (const n of numbers) {
  const mine = sender.whatsappNumber(n)
  const theirs = appPdf.whatsappNumber(n)
  if (mine !== theirs) {
    bad++
    console.log(`  DISAGREE  ${JSON.stringify(n).padEnd(18)} sender=${JSON.stringify(mine)} app=${JSON.stringify(theirs)}`)
  }
}

fs.rmSync(out, { recursive: true, force: true })
console.log(bad ? `\n${bad} disagreement(s)` : `\nthe two agree on all ${cases.length + 3 + numbers.length} cases`)
process.exit(bad ? 1 : 0)
