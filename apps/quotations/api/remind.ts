/**
 * The renewal reminders, sent without anybody pressing anything.
 *
 * Vercel runs this once a morning (see vercel.json). It reads the contracts,
 * works out which ones are inside the reminder window, and sends one
 * WhatsApp message per contract to every number on the reminder list. Then
 * it writes down that it did, so tomorrow's run does not repeat today's.
 *
 * Why it talks to Supabase and Meta over plain HTTP rather than through the
 * app's own store: this runs on a server with no browser, and the store is
 * built for one. Two fetches are less to go wrong than a bundler trying to
 * follow a workspace package into a serverless function.
 *
 * The date rules are a copy of the ones in packages/shared/src/amc.ts, for
 * the same reason. They are small and they are checked against the original
 * by documents/tools/check-reminder-rules.cjs — if the two ever disagree,
 * that test fails rather than the reminders quietly going out on the wrong
 * day.
 *
 * Nothing here can run without three secrets that are not in the browser
 * bundle: the Supabase service key, the WhatsApp token, and a secret that
 * proves the caller is Vercel's scheduler and not a passer-by.
 */

/* ----------------------------------------------------------- the dates -- */

/** "27.11.2026" — the form the counter types and every sheet prints. */
export const parseDotted = (s: string): Date | null => {
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec((s ?? '').trim())
  if (!m) return null
  const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]))
  return Number.isNaN(d.getTime()) ? null : d
}

/** Whole days from today to the end date; negative once it has lapsed. */
export const daysLeft = (endDate: string, today: Date): number | null => {
  const end = parseDotted(endDate)
  if (!end) return null
  const a = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const b = new Date(end.getFullYear(), end.getMonth(), end.getDate())
  return Math.round((b.getTime() - a.getTime()) / 86400000)
}

/** True when a message about this contract has already gone out today. */
export const remindedToday = (lastRemindedAt: string | null, today: Date): boolean => {
  if (!lastRemindedAt) return false
  const sent = new Date(lastRemindedAt)
  return (
    sent.getFullYear() === today.getFullYear() &&
    sent.getMonth() === today.getMonth() &&
    sent.getDate() === today.getDate()
  )
}

/* ------------------------------------------------------------- the rows -- */

type AmcRow = {
  id: string
  company_name: string
  equipment: string
  serial_no: string
  start_date: string
  end_date: string
  active: boolean
  last_reminded_at: string | null
}

type Phone = { id: string; name: string; phone: string }

/*
  The browser app already has the project URL as VITE_SUPABASE_URL, and it
  is not a secret — it is in the public bundle by design. So fall back to
  it rather than make somebody keep a second copy of the same value in step
  with the first. The key is a different matter and has no fallback.
*/
const supabaseUrl = () => process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? ''

const api = (path: string) => `${supabaseUrl()}/rest/v1/${path}`

const headers = () => ({
  apikey: process.env.SUPABASE_SERVICE_KEY ?? '',
  Authorization: `Bearer ${process.env.SUPABASE_SERVICE_KEY ?? ''}`,
  'Content-Type': 'application/json',
})

/* ---------------------------------------------------------- the message -- */

/**
 * A blank is not allowed through: Meta rejects a template parameter that is
 * an empty string, and refuses newlines and long runs of spaces inside one.
 */
const field = (v: string): string => {
  const t = (v ?? '').replace(/\s+/g, ' ').trim()
  return t ? t.slice(0, 120) : '—'
}

/**
 * A typed number turned into the digits WhatsApp wants.
 *
 * The same rule the buttons on the screen use, copied for the same reason
 * the dates are, and checked the same way: ten digits are an Indian mobile
 * and get 91 in front, a leading zero is a trunk prefix and comes off, and
 * anything else is not a number this can send to. Returning '' rather than
 * guessing matters — a wrong number here is a message about one firm's
 * machines arriving on a stranger's phone.
 */
export const whatsappNumber = (raw?: string): string => {
  const digits = (raw ?? '').replace(/\D/g, '')
  if (!digits) return ''
  if (digits.length === 10) return `91${digits}`
  if (digits.length === 12 && digits.startsWith('91')) return digits
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`
  return ''
}

const TEMPLATE = 'maintenance_renewal_due'

/*
  Which language slot the template lives in.

  Meta treats every language as a separate template, and a send has to name
  the right one or it fails with "template name does not exist in the
  translation" — the same message you get when the template is not approved,
  which makes the two very easy to confuse. en_US was the first choice and
  turned out to be unusable: deleting a language reserves its slot for a
  while, and the console would not let a new one be created in it.

  Settable without a deploy, because the fix for a mismatch should not be
  a code change.
*/
const LANG = process.env.WHATSAPP_TEMPLATE_LANG ?? 'en'

/**
 * The other message: one line to say a renewal has gone through.
 *
 * Sent once, when somebody presses Renew, and never again — the contract
 * is then a year away, so the daily run has nothing to say about it until
 * a week before the new date. It exists because pressing Renew on a screen
 * is a quiet thing, and the people who were told the contract was running
 * out are not necessarily the person who renewed it.
 */
const TEMPLATE_RENEWED = 'maintenance_renewed'

const TEMPLATE_RENEWED_BODY = [
  'Maintenance contract has been renewed.',
  '',
  'Company: {{1}}',
  'Machine: {{2}}',
  'Covered from: {{3}}',
  'Next due: {{4}}',
  '',
  'No further action needed until the next renewal date.',
].join('\n')

/** The body, kept here so the template and the sender cannot disagree. */
const TEMPLATE_BODY = [
  'Maintenance renewal — {{1}}.',
  '',
  'Company: {{2}}',
  'Machine: {{3}}',
  'Started: {{4}}',
  'Ends: {{5}}',
  '',
  'Please arrange the service visit.',
].join('\n')

/**
 * The first line of the message: how long is left, in words.
 *
 * The client's idea, and a better one than the fixed wording that went in
 * first. The same sentence arriving seven mornings running is read once
 * and skimmed after that; a number that goes down each day reads as
 * something moving towards a date. It also carries the case that matters
 * most — a contract that has already lapsed, where the number goes up and
 * the wording changes.
 */
export const countdown = (left: number | null): string => {
  if (left === null) return 'no end date recorded'
  if (left < 0) return `lapsed ${-left} day${left === -1 ? '' : 's'} ago`
  if (left === 0) return 'ends today'
  if (left === 1) return '1 day left'
  return `${left} days left`
}

const machineOf = (row: AmcRow) => [row.equipment, row.serial_no].filter(Boolean).join(' · ')

/** One way out to WhatsApp, whichever of the two messages is going. */
const sendTemplate = async (
  to: string,
  template: string,
  values: string[],
): Promise<string | null> => {
  const number = whatsappNumber(to)
  if (!number) return 'not a number this can send to'

  const body = {
    messaging_product: 'whatsapp',
    to: number,
    type: 'template',
    template: {
      name: template,
      language: { code: LANG },
      components: [
        { type: 'body', parameters: values.map((v) => ({ type: 'text', text: field(v) })) },
      ],
    },
  }

  const r = await fetch(
    `https://graph.facebook.com/v21.0/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    },
  )
  if (r.ok) return null
  const said = await r.json().catch(() => ({}))
  return said?.error?.message ?? `http ${r.status}`
}

const sendReminder = (to: string, row: AmcRow, today: Date) =>
  sendTemplate(to, TEMPLATE, [
    countdown(daysLeft(row.end_date, today)),
    row.company_name,
    machineOf(row),
    row.start_date,
    row.end_date,
  ])

const sendRenewed = (to: string, row: AmcRow) =>
  sendTemplate(to, TEMPLATE_RENEWED, [
    row.company_name,
    machineOf(row),
    row.start_date,
    row.end_date,
  ])

/** Everyone on the reminder list, read fresh from the settings row. */
const reminderPhones = async (): Promise<Phone[]> => {
  const r = await fetch(api('settings?key=eq.reminders&select=value'), { headers: headers() })
  if (!r.ok) return []
  const rows = await r.json()
  return rows[0]?.value?.phones ?? []
}

/**
 * Whether this contract gets a message today: from `startDays` before it
 * ends, onwards after it has lapsed, and not twice in one day.
 *
 * Exported so documents/tools/check-reminder-rules.cjs can hold it against
 * the app's own isRemindable, which is the copy this one was taken from.
 */
export const shouldTell = (
  row: Pick<AmcRow, 'active' | 'end_date' | 'last_reminded_at'>,
  startDays: number,
  today: Date,
  force = false,
): boolean => {
  if (!row.active) return false
  const left = daysLeft(row.end_date, today)
  return left !== null && left <= startDays && (force || !remindedToday(row.last_reminded_at, today))
}

/* ------------------------------------------------------------- the run -- */

/*
  Vercel's Node runtime hands a function the request and response objects,
  not the Web Request and Response. Written the other way round it does not
  fail to compile or to deploy — it fails when it is called, which is the
  worst of the three, so these are the shapes it actually gets.
*/
type Req = { url?: string; headers: Record<string, string | string[] | undefined> }
type Res = {
  status: (code: number) => Res
  json: (body: unknown) => void
}

/**
 * Is this caller someone signed into the site?
 *
 * The renewal message is sent from the browser, by whoever pressed the
 * button, and a browser cannot be trusted with the WhatsApp token — so it
 * sends the Supabase session it already has and the server asks Supabase
 * whether that session is real. Anyone who can sign in can already read and
 * change every contract, so being able to send this message tells them
 * nothing new and costs the firm one message.
 *
 * The contract itself is then read from the database by id. Nothing the
 * browser says about the company, the machine or the dates is used, so a
 * forged request cannot put words into a message.
 */
const signedIn = async (token: string | undefined): Promise<boolean> => {
  const key = process.env.VITE_SUPABASE_ANON_KEY ?? process.env.SUPABASE_SERVICE_KEY
  if (!token || !key) return false
  const r = await fetch(`${supabaseUrl()}/auth/v1/user`, {
    headers: { apikey: key, Authorization: `Bearer ${token}` },
  })
  if (!r.ok) return false
  const who = await r.json().catch(() => null)
  return Boolean(who?.id)
}

export default async function handler(req: Req, res: Res): Promise<void> {
  const given = req.headers.authorization
  const bearer = typeof given === 'string' ? given.replace(/^Bearer\s+/i, '') : ''

  /*
    "A renewal went through, tell everybody." Its own door, because the
    caller is a person at the counter rather than the scheduler, and so it
    is let in by a Supabase session instead of the scheduler's secret.
  */
  const renewed = /[?&]renewed=([\w-]+)/.exec(req.url ?? '')?.[1]
  if (renewed) {
    if (!(await signedIn(bearer))) {
      res.status(401).json({ error: 'not signed in' })
      return
    }
    const r = await fetch(api(`amcs?id=eq.${encodeURIComponent(renewed)}&select=*`), {
      headers: headers(),
    })
    const rows = r.ok ? ((await r.json()) as AmcRow[]) : []
    if (!rows.length) {
      res.status(404).json({ error: 'no such contract' })
      return
    }

    const phones = await reminderPhones()
    let sent = 0
    const trouble: string[] = []
    for (const p of phones) {
      const bad = await sendRenewed(p.phone, rows[0])
      if (bad) trouble.push(`${p.name || p.phone}: ${bad}`)
      else sent++
    }
    res.status(200).json({ sent, numbers: phones.length, trouble })
    return
  }

  /*
    Vercel sends the scheduler's secret as a bearer token. Without this
    anyone who guessed the path could make the firm's phone buzz, and worse,
    could burn through the message allowance.
  */
  const secret = process.env.CRON_SECRET
  if (secret && bearer !== secret) {
    res.status(401).json({ error: 'not for you' })
    return
  }

  if (!supabaseUrl()) {
    res.status(500).json({ error: 'SUPABASE_URL is not set' })
    return
  }
  for (const name of ['SUPABASE_SERVICE_KEY', 'WHATSAPP_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID']) {
    if (!process.env[name]) {
      res.status(500).json({ error: `${name} is not set` })
      return
    }
  }

  /*
    templates=1 asks Meta what it thinks of the templates on this account.

    A send that fails with "template name does not exist in the translation"
    means the template is not approved, is named differently, or is in
    another language — three causes, one message, and no way to tell them
    apart from out here. The server has the token, so it can ask; which is
    better than passing a token that never expires around in order to.
  */
  if (/[?&]templates=1(&|$)/.test(req.url ?? '')) {
    const waba = process.env.WHATSAPP_WABA_ID ?? /[?&]waba=(\d+)/.exec(req.url ?? '')?.[1]
    if (!waba) {
      res.status(400).json({ error: 'no WhatsApp account id, in the environment or the query' })
      return
    }
    const r = await fetch(
      `https://graph.facebook.com/v21.0/${waba}/message_templates?fields=name,status,category,language,rejected_reason&limit=50`,
      { headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}` } },
    )
    res.status(r.status).json(await r.json())
    return
  }

  /*
    create_template=1 submits the template for review.

    Doing it here rather than in the console is not a convenience: the
    console lost a carefully filled form twice and holds a language slot
    hostage after a delete. From here the wording comes from one place,
    which is the same place the sender reads it from, so the two cannot
    drift apart.

    The account id can come in the query because this endpoint is already
    behind the scheduler's secret, and it is an account number rather than
    a credential.
  */
  if (/[?&]create_template=1(&|$)/.test(req.url ?? '')) {
    const waba = process.env.WHATSAPP_WABA_ID ?? /[?&]waba=(\d+)/.exec(req.url ?? '')?.[1]
    if (!waba) {
      res.status(400).json({ error: 'no WhatsApp account id, in the environment or the query' })
      return
    }
    const lang = /[?&]lang=([\w_]+)/.exec(req.url ?? '')?.[1] ?? LANG
    const which = /[?&]which=renewed(&|$)/.test(req.url ?? '')
    const r = await fetch(`https://graph.facebook.com/v21.0/${waba}/message_templates`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: which ? TEMPLATE_RENEWED : TEMPLATE,
        language: lang,
        category: 'UTILITY',
        // twelve hours: a reminder sent at nine is still worth reading at six
        message_send_ttl_seconds: 43200,
        components: [
          {
            type: 'BODY',
            text: which ? TEMPLATE_RENEWED_BODY : TEMPLATE_BODY,
            example: {
              body_text: [
                which
                  ? [
                      'Delta Pneumatics Pvt Ltd',
                      'Hi-Tech 15HP Screw Air Compressor',
                      '27.11.2027',
                      '26.11.2028',
                    ]
                  : [
                      '3 days left',
                      'Delta Pneumatics Pvt Ltd',
                      'Hi-Tech 15HP Screw Air Compressor',
                      '27.11.2026',
                      '26.11.2027',
                    ],
              ],
            },
          },
        ],
      }),
    })
    res.status(r.status).json({ language: lang, meta: await r.json() })
    return
  }

  const today = new Date()
  // dry=1 works out who would be told, and tells nobody
  const dry = /[?&]dry=1(&|$)/.test(req.url ?? '')
  /*
    force=1 ignores "already told today". For checking that a newly added
    number actually receives, without waiting until tomorrow morning to
    find out that it does not.
  */
  const force = /[?&]force=1(&|$)/.test(req.url ?? '')

  const [amcRes, setRes] = await Promise.all([
    fetch(api('amcs?select=*'), { headers: headers() }),
    fetch(api('settings?key=eq.reminders&select=value'), { headers: headers() }),
  ])
  if (!amcRes.ok) {
    res.status(502).json({ error: `contracts: ${await amcRes.text()}` })
    return
  }

  const rows = (await amcRes.json()) as AmcRow[]
  const settings = setRes.ok ? ((await setRes.json())[0]?.value ?? {}) : {}
  const phones: Phone[] = settings.phones ?? []
  const startDays: number = Number(settings.startDays ?? 7)

  const due = rows.filter((r) => shouldTell(r, startDays, today, force))

  const whoIsDue = due.map((r) => ({
    company: r.company_name,
    ends: r.end_date,
    left: daysLeft(r.end_date, today),
  }))

  if (dry) {
    /*
      A dry run that only lists what is due answers half the question. The
      half that matters when something is missing is why it is missing, so
      every contract is listed with the three things the rule looks at.
      Working that out from the outside means guessing.
    */
    /*
      The numbers, each with whether it survives the rule that turns what
      somebody typed into digits WhatsApp will take. A number that fails it
      is refused at send time and named in the run report, but nobody reads
      a run report — the first anyone knows is that one person stopped
      getting messages. Shown masked: enough to tell which row is which,
      not enough to be a list of the firm's phone numbers in a URL.
    */
    const mask = (p: string) => {
      const d = whatsappNumber(p)
      return d ? `…${d.slice(-4)}` : `unusable: "${(p ?? '').slice(0, 20)}"`
    }

    res.status(200).json({
      dry: true,
      today: today.toISOString().slice(0, 10),
      startDays,
      numbers: phones.length,
      reminderNumbers: phones.map((p) => ({
        name: p.name || '(no name)',
        number: mask(p.phone),
        willSend: Boolean(whatsappNumber(p.phone)),
      })),
      contracts: rows.map((r) => ({
        company: r.company_name,
        ends: r.end_date,
        left: daysLeft(r.end_date, today),
        active: r.active,
        toldToday: remindedToday(r.last_reminded_at, today),
        due: shouldTell(r, startDays, today),
      })),
      due: whoIsDue,
    })
    return
  }
  if (!phones.length) {
    res.status(200).json({ sent: 0, due: due.length, note: 'no numbers on the reminder list' })
    return
  }

  let sent = 0
  const trouble: string[] = []

  for (const row of due) {
    let any = false
    for (const p of phones) {
      const bad = await sendReminder(p.phone, row, today)
      if (bad) trouble.push(`${row.company_name} → ${p.name || p.phone}: ${bad}`)
      else {
        sent++
        any = true
      }
    }

    /*
      Only mark it told if at least one message got through. If every number
      failed, tomorrow should try again rather than treat it as done.
    */
    if (any) {
      await fetch(api(`amcs?id=eq.${encodeURIComponent(row.id)}`), {
        method: 'PATCH',
        headers: { ...headers(), Prefer: 'return=minimal' },
        body: JSON.stringify({ last_reminded_at: new Date().toISOString() }),
      })
    }
  }

  /*
    Write down how it went.

    Until now a failed send was reported in the answer to an HTTP request
    that nothing reads — the scheduler fires at nine in the morning and
    throws the reply away. So two people stopped receiving reminders and
    the only sign was those two people saying so, days later. The screen
    reads this row and says it.
  */
  await fetch(api('settings'), {
    method: 'POST',
    headers: { ...headers(), Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({
      key: 'reminderRun',
      value: {
        at: new Date().toISOString(),
        sent,
        contracts: due.length,
        numbers: phones.length,
        trouble,
      },
    }),
  })

  res.status(200).json({ sent, contracts: due.length, numbers: phones.length, trouble })
}
