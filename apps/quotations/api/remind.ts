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

const send = async (to: string, row: AmcRow, today: Date): Promise<string | null> => {
  const number = whatsappNumber(to)
  if (!number) return 'not a number this can send to'

  const machine = [row.equipment, row.serial_no].filter(Boolean).join(' · ')
  const body = {
    messaging_product: 'whatsapp',
    to: number,
    type: 'template',
    template: {
      name: TEMPLATE,
      language: { code: 'en_US' },
      components: [
        {
          type: 'body',
          parameters: [
            { type: 'text', text: field(countdown(daysLeft(row.end_date, today))) },
            { type: 'text', text: field(row.company_name) },
            { type: 'text', text: field(machine) },
            { type: 'text', text: field(row.start_date) },
            { type: 'text', text: field(row.end_date) },
          ],
        },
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
): boolean => {
  if (!row.active) return false
  const left = daysLeft(row.end_date, today)
  return left !== null && left <= startDays && !remindedToday(row.last_reminded_at, today)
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

export default async function handler(req: Req, res: Res): Promise<void> {
  /*
    Vercel sends the scheduler's secret as a bearer token. Without this
    anyone who guessed the path could make the firm's phone buzz, and worse,
    could burn through the message allowance.
  */
  const secret = process.env.CRON_SECRET
  const given = req.headers.authorization
  if (secret && given !== `Bearer ${secret}`) {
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
    const waba = process.env.WHATSAPP_WABA_ID
    if (!waba) {
      res.status(500).json({ error: 'WHATSAPP_WABA_ID is not set' })
      return
    }
    const r = await fetch(
      `https://graph.facebook.com/v21.0/${waba}/message_templates?fields=name,status,category,language,rejected_reason&limit=50`,
      { headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}` } },
    )
    res.status(r.status).json(await r.json())
    return
  }

  const today = new Date()
  // dry=1 works out who would be told, and tells nobody
  const dry = /[?&]dry=1(&|$)/.test(req.url ?? '')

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

  const due = rows.filter((r) => shouldTell(r, startDays, today))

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
    res.status(200).json({
      dry: true,
      today: today.toISOString().slice(0, 10),
      startDays,
      numbers: phones.length,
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
      const bad = await send(p.phone, row, today)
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

  res.status(200).json({ sent, contracts: due.length, numbers: phones.length, trouble })
}
