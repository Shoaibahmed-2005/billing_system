import { useEffect, useMemo, useState } from 'react'
import {
  amcStatus,
  daysLeft,
  DUE_WINDOW_DAYS,
  formatDotted,
  needingReminder,
  oneYearOn,
  parseDotted,
  renewed,
  reminderText,
  STATUS_LABEL,
  type Amc,
  type AmcStatus,
} from '@naveen/shared/amc'
import { accessToken } from '@naveen/shared/auth'
import {
  DEFAULT_REMINDERS,
  type ReminderPhone,
  type ReminderRun,
  type ReminderSettings,
} from '@naveen/shared/reminders'
import type { Company, Product } from '@naveen/shared/types'
import {
  deleteAmc,
  getReminderRun,
  getReminders,
  listAmcs,
  newId,
  saveAmc,
  saveReminders,
} from '@naveen/shared/store'
import { whatsappNumber } from '@naveen/shared/pdf'
import { money } from '@naveen/shared/format'
import { Button, Card, Empty, Field, Input, Modal, Pill, SearchSelect, Select, TextArea } from '@naveen/shared/ui'

/**
 * Annual maintenance.
 *
 * The firm supplies a machine and then services it for a year at a time,
 * renewed like an insurance policy. What this screen is for is the renewal
 * not being missed.
 *
 * The reminder goes to every number on the list in the settings — as many
 * as they care to add, whoever they belong to. It says which company, which
 * machine, and by when.
 *
 * Lapsed contracts sit at the top of the due list, above ones merely
 * expiring soon. A contract that ran out three weeks ago is the urgent one,
 * and sorting it below next month's is how it gets forgotten.
 *
 * Sending is by hand for the moment — a button that opens WhatsApp with the
 * message ready for each of the firm's numbers — because the Meta
 * credentials for automatic sending are not available yet. When they are,
 * the job that sends them reads exactly the same `needingReminder` list and
 * writes back `lastRemindedAt`; nothing on this screen changes.
 */
export default function MaintenancePage({
  companies,
  products,
  draft = null,
  onDraftUsed,
}: {
  companies: Company[]
  products: Product[]
  /** a contract begun from a quotation, to open in the form ready to check */
  draft?: Amc | null
  onDraftUsed?: () => void
}) {
  const [list, setList] = useState<Amc[]>([])
  const [reminders, setReminders] = useState<ReminderSettings>(DEFAULT_REMINDERS)
  const [editing, setEditing] = useState<Amc | null>(null)
  const [whoOpen, setWhoOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [trouble, setTrouble] = useState('')

  /**
   * Loading can fail for one reason that is nobody's mistake: the database
   * has not had the maintenance table added to it yet. Say so in words
   * someone can act on, rather than sitting on an empty screen forever.
   */
  /**
   * Another year, from the day after the last one ended.
   *
   * The whole point of the screen is the renewal, so it is one press rather
   * than opening the contract and typing two dates — and typing them is
   * where a year becomes eleven months by accident.
   */
  const notifyRenewed = async (id: string) => {
    try {
      const token = await accessToken()
      if (!token) return
      await fetch(`/api/remind?renewed=${encodeURIComponent(id)}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
    } catch {
      // Renewal is already saved; don't block the screen if the message couldn't go out.
    }
  }

  const renew = async (a: Amc) => {
    const next = renewed(a)
    await saveAmc(next)
    await reload()
    void notifyRenewed(next.id)
  }

  /*
    How the last automatic run went. A send that Meta refuses — a number it
    is not allowed to message, most often — used to be reported only in the
    answer to the scheduler's own request, which nothing reads. Two numbers
    were dead for days before anybody noticed, and the only symptom was two
    people saying they had stopped getting messages.
  */
  const [lastRun, setLastRun] = useState<ReminderRun | null>(null)

  const reload = async () => {
    try {
      setList(await listAmcs())
      setReminders(await getReminders())
      setLastRun(await getReminderRun())
      setTrouble('')
      setLoaded(true)
    } catch (e) {
      const said = e instanceof Error ? e.message : String(e)
      setTrouble(
        /relation|does not exist|schema cache|404/i.test(said)
          ? 'The maintenance table is not in the database yet. Run supabase/schema.sql against it, then reload this page.'
          : said,
      )
    }
  }
  useEffect(() => {
    void reload()
  }, [])

  /*
    Arriving from a quotation with a contract already filled in. It opens in
    the form rather than saving itself, because the dates and the machine
    are a reading of the quotation and somebody should agree with them
    before they become a contract.
  */
  useEffect(() => {
    if (!draft) return
    setEditing(draft)
    onDraftUsed?.()
  }, [draft, onDraftUsed])

  const due = useMemo(() => needingReminder(list), [list])
  const rest = useMemo(() => list.filter((a) => !due.some((d) => d.id === a.id)), [list, due])

  const blank = (): Amc => {
    const today = formatDotted(new Date())
    return {
      id: newId('amc'),
      companyId: null,
      companyName: '',
      equipment: '',
      productId: null,
      invoiceNo: '',
      serialNo: '',
      startDate: today,
      endDate: oneYearOn(today),
      amount: null,
      notes: '',
      active: true,
      createdAt: new Date().toISOString(),
    }
  }

  return (
    <div className="anim-rise mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-[30px] font-semibold leading-none tracking-tight text-ink">
            Maintenance
          </h1>
          <p className="mt-1.5 text-[13px] text-muted">
            {list.length} contract{list.length === 1 ? '' : 's'} · {due.length} needing attention
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setWhoOpen(true)}>
            Reminder numbers{reminders.phones.length ? ` (${reminders.phones.length})` : ''}
          </Button>
          <Button size="sm" onClick={() => setEditing(blank())}>
            Add a contract
          </Button>
        </div>
      </header>

      {trouble ? (
        <div className="mb-5 rounded-xl2 border border-clay/40 bg-clay/10 px-4 py-3 text-[12.5px] text-ink">
          <b>Nothing could be loaded.</b> {trouble}
        </div>
      ) : null}

      {lastRun?.trouble?.length ? (
        <div className="mb-5 rounded-xl2 border border-clay/40 bg-clay/10 px-4 py-3 text-[12.5px] text-ink">
          <b>
            {lastRun.trouble.length === 1
              ? 'One reminder did not get through'
              : `${lastRun.trouble.length} reminders did not get through`}
            .
          </b>{' '}
          Last run {new Date(lastRun.at).toLocaleString()}, {lastRun.sent} sent.
          <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-ink-2">
            {lastRun.trouble.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          <p className="mt-1.5 text-ink-2">
            A number has to be registered with the WhatsApp sender as well as added here. On the
            free test number that is the recipient list on Meta&rsquo;s API Setup page, five at
            most.
          </p>
        </div>
      ) : null}

      {reminders.phones.length === 0 && loaded ? (
        <div className="mb-5 rounded-xl2 border border-copper/40 bg-copper-soft/40 px-4 py-3 text-[12.5px] text-ink-2">
          No numbers on the reminder list yet, so there is nowhere for a renewal notice to go.
          Add them under <b>Reminder numbers</b>.
        </div>
      ) : null}

      {!loaded ? null : list.length === 0 ? (
        <Card>
          <Empty
            title="No maintenance contracts yet"
            note="Add one when a machine goes out, and it appears here before the year is up."
          />
        </Card>
      ) : (
        <div className="space-y-6">
          <section>
            <h2 className="mb-2.5 text-[11px] font-bold uppercase tracking-[0.09em] text-muted">
              Needs attention — lapsed, or ending within {DUE_WINDOW_DAYS} days
            </h2>
            {due.length === 0 ? (
              <Card>
                <Empty title="Nothing due" note="Every contract has more than six weeks left." />
              </Card>
            ) : (
              <div className="stagger space-y-3">
                {due.map((a) => (
                  <Row
                    key={a.id}
                    amc={a}
                    phones={reminders.phones}
                    startDays={reminders.startDays}
                    onEdit={() => setEditing(a)}
                    onRenew={() => void renew(a)}
                  />
                ))}
              </div>
            )}
          </section>

          {rest.length > 0 ? (
            <section>
              <h2 className="mb-2.5 text-[11px] font-bold uppercase tracking-[0.09em] text-muted">
                The rest
              </h2>
              <div className="space-y-3">
                {rest.map((a) => (
                  <Row
                    key={a.id}
                    amc={a}
                    phones={reminders.phones}
                    startDays={reminders.startDays}
                    onEdit={() => setEditing(a)}
                    onRenew={() => void renew(a)}
                  />
                ))}
              </div>
            </section>
          ) : null}
        </div>
      )}

      {editing ? (
        <ContractForm
          amc={editing}
          companies={companies}
          products={products}
          onClose={() => setEditing(null)}
          onDone={async () => {
            setEditing(null)
            await reload()
          }}
        />
      ) : null}

      {whoOpen ? (
        <WhoGetsTold
          settings={reminders}
          onClose={() => setWhoOpen(false)}
          onDone={async () => {
            setWhoOpen(false)
            await reload()
          }}
        />
      ) : null}
    </div>
  )
}

const TONE: Record<AmcStatus, 'sage' | 'copper' | 'clay'> = {
  running: 'sage',
  due: 'copper',
  expired: 'clay',
  stopped: 'sage',
  undated: 'copper',
}

function Row({
  amc,
  phones,
  startDays,
  onEdit,
  onRenew,
}: {
  amc: Amc
  phones: ReminderPhone[]
  /** how many days before the end date the messages begin */
  startDays: number
  onEdit: () => void
  onRenew: () => void
}) {
  const [confirmRenew, setConfirmRenew] = useState(false)
  const status = amcStatus(amc)
  const left = daysLeft(amc)
  const needs = status === 'due' || status === 'expired'

  const when =
    left === null
      ? 'no end date'
      : left < 0
        ? `lapsed ${-left} day${left === -1 ? '' : 's'} ago`
        : left === 0
          ? 'ends today'
          : `${left} day${left === 1 ? '' : 's'} left`

  /*
    What the automatic reminders will actually do about this one.

    This list shows everything ending within 45 days, because that is a
    useful thing to look at. The messages start far later than that — at
    whatever "Start reminding" is set to — so a card could say DUE for six
    weeks while nothing was being sent, and the two readings of that word
    are impossible to tell apart. Now the card says which it is.
  */
  const telling =
    !amc.active || left === null
      ? ''
      : !phones.length
        ? 'no reminder numbers set'
        : left <= startDays
          ? 'reminders going out daily'
          : `reminders start in ${left - startDays} day${left - startDays === 1 ? '' : 's'}`

  return (
    <Card className="transition-all duration-200 hover:-translate-y-0.5 hover:border-line-2">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 px-4 py-4 sm:px-6">
        <div className="min-w-[200px] flex-1">
          <div className="text-[14.5px] font-bold text-ink">{amc.companyName || 'Unnamed'}</div>
          <div className="text-[12px] text-muted">
            {amc.equipment || 'No machine named'}
            {amc.serialNo ? ` · ${amc.serialNo}` : ''}
          </div>
        </div>

        <div className="min-w-[128px]">
          <div className="text-[12.5px] text-ink">
            {amc.startDate || '—'} → {amc.endDate || '—'}
          </div>
          <div className="text-[11.5px] text-muted">{when}</div>
          {telling ? (
            <div
              className={`text-[11.5px] ${
                telling === 'reminders going out daily' ? 'font-semibold text-sage' : 'text-muted'
              }`}
            >
              {telling}
            </div>
          ) : null}
        </div>

        <Pill tone={TONE[status]}>{STATUS_LABEL[status]}</Pill>

        {amc.amount !== null ? (
          <div className="text-[13px] font-semibold text-ink">{money(amc.amount)}</div>
        ) : null}

        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          {needs
            ? phones.map((p) => <TellButton key={p.id} amc={amc} to={p} />)
            : null}

          {/*
            Renewing moves both dates and is not obvious to undo, so it says
            which year it is about to write before it writes it.
          */}
          {needs && amc.endDate ? (
            confirmRenew ? (
              <>
                <span className="text-[12px] text-muted">
                  To {oneYearOn(nextStart(amc.endDate))}?
                </span>
                <Button
                  size="sm"
                  onClick={() => {
                    setConfirmRenew(false)
                    onRenew()
                  }}
                >
                  Yes
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirmRenew(false)}>
                  No
                </Button>
              </>
            ) : (
              <Button variant="outline" size="sm" onClick={() => setConfirmRenew(true)}>
                Renew
              </Button>
            )
          ) : null}

          <Button variant="ghost" size="sm" onClick={onEdit}>
            Edit
          </Button>
        </div>
      </div>
    </Card>
  )
}

/** The day after a contract ran out, which is where its next year starts. */
const nextStart = (endDate: string): string => {
  const end = parseDotted(endDate)
  if (!end) return ''
  return formatDotted(new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1))
}

/** Opens WhatsApp with the renewal details ready to send to one of the reminder numbers. */
function TellButton({ amc, to }: { amc: Amc; to: ReminderPhone }) {
  const digits = whatsappNumber(to.phone)
  const text = reminderText(amc)
  const href = digits
    ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}`
    : `https://wa.me/?text=${encodeURIComponent(text)}`

  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      title={`Tell ${to.name || to.phone}`}
      className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-line-2 bg-card px-3 text-[12.5px] font-semibold text-ink transition-colors hover:border-copper hover:text-copper"
    >
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
        <path
          d="M20.5 11.5a8.5 8.5 0 01-12.6 7.4L3.5 20.5l1.7-4.3A8.5 8.5 0 1120.5 11.5z"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
      </svg>
      {to.name || 'Tell'}
    </a>
  )
}

function WhoGetsTold({
  settings,
  onClose,
  onDone,
}: {
  settings: ReminderSettings
  onClose: () => void
  onDone: () => void
}) {
  const [s, setS] = useState<ReminderSettings>(settings)

  const add = () =>
    setS((x) => ({ ...x, phones: [...x.phones, { id: newId('r'), name: '', phone: '' }] }))
  const patch = (id: string, p: Partial<ReminderPhone>) =>
    setS((x) => ({ ...x, phones: x.phones.map((q) => (q.id === id ? { ...q, ...p } : q)) }))
  const remove = (id: string) =>
    setS((x) => ({ ...x, phones: x.phones.filter((q) => q.id !== id) }))

  const [saving, setSaving] = useState(false)
  const [trouble, setTrouble] = useState('')

  return (
    <Modal
      open
      onClose={onClose}
      title="Reminder numbers"
      subtitle="Every number here gets the renewal reminder. Add as many as you like."
      width="max-w-xl"
    >
      <div className="space-y-4">
        <Field label="Start reminding" hint="Days before the end date. It then repeats daily.">
          <Input
            value={String(s.startDays)}
            onChange={(e) => setS({ ...s, startDays: Number(e.target.value) || 0 })}
          />
        </Field>

        <div className="rounded-xl2 border border-line bg-bone/50 px-4 py-3.5">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[12.5px] font-bold text-ink">Numbers</span>
            <Button variant="outline" size="sm" onClick={add}>
              + Add a number
            </Button>
          </div>

          {s.phones.length === 0 ? (
            <p className="text-[12px] text-muted">
              None yet. Add whoever should know a renewal is coming up.
            </p>
          ) : (
            <div className="space-y-2">
              {s.phones.map((p) => (
                <div key={p.id} className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <Input
                      value={p.name}
                      placeholder="Name"
                      onChange={(e) => patch(p.id, { name: e.target.value })}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <Input
                      value={p.phone}
                      placeholder="WhatsApp number"
                      onChange={(e) => patch(p.id, { phone: e.target.value })}
                    />
                  </div>
                  <button
                    onClick={() => remove(p.id)}
                    aria-label="Remove number"
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-clay/12 hover:text-clay"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/*
          Saying out loud that nothing is kept until Save is pressed. The
          numbers are typed into a list that looks saved as you type, and
          the first time this was used for real the numbers were typed, the
          window was closed, and the reminder list was still empty.
        */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-4">
          {trouble ? (
            <p className="mr-auto text-[12px] font-semibold text-clay">{trouble}</p>
          ) : (
            <p className="mr-auto text-[12px] text-muted">
              Nothing is kept until you press Save.
            </p>
          )}
          <Button variant="ghost" size="sm" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={saving}
            onClick={async () => {
              setTrouble('')
              setSaving(true)
              try {
                await saveReminders(s)
                onDone()
              } catch (e) {
                // a save that failed in silence is how the list stayed empty
                setTrouble(e instanceof Error ? e.message : 'Could not save the numbers.')
              } finally {
                setSaving(false)
              }
            }}
          >
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}

function ContractForm({
  amc,
  companies,
  products,
  onClose,
  onDone,
}: {
  amc: Amc
  companies: Company[]
  products: Product[]
  onClose: () => void
  onDone: () => void
}) {
  const [a, setA] = useState<Amc>(amc)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const set = <K extends keyof Amc>(k: K, v: Amc[K]) => setA((x) => ({ ...x, [k]: v }))

  /* The year runs from the start date, so moving it moves the end with it —
     unless the end has been typed over by hand, which wins. */
  const setStart = (startDate: string) =>
    setA((x) => ({
      ...x,
      startDate,
      endDate: x.endDate === oneYearOn(x.startDate) ? oneYearOn(startDate) : x.endDate,
    }))

  return (
    <Modal open onClose={onClose} title="Maintenance contract" width="max-w-2xl">
      <div className="space-y-4">
        <div className="grid gap-3.5 sm:grid-cols-2">
          <Field label="Company (pick to auto-fill Name & Address)" className="sm:col-span-2">
            <SearchSelect
              value={a.companyId ?? ''}
              onChange={(id) => {
                const c = companies.find((x) => x.id === id) ?? null
                setA((x) => ({
                  ...x,
                  companyId: c?.id ?? null,
                  companyName: c?.name ?? x.companyName,
                  notes: c ? c.addressLines.join('\n') : x.notes,
                }))
              }}
              options={companies
                .filter((c) => c.active)
                .map((c) => ({
                  value: c.id,
                  label: `${c.name} — ${c.state}`,
                }))}
              placeholder="Select a company…"
              searchPlaceholder="Search company…"
              emptyText="No matching company"
            />
          </Field>

          <Field label="Name" className="sm:col-span-2">
            <Input
              value={a.companyName}
              onChange={(e) => set('companyName', e.target.value)}
              placeholder="e.g. Chettinad Hospital Urban Health Centre (Uhc)"
            />
          </Field>

          <Field label="Address" className="sm:col-span-2">
            <TextArea
              rows={2}
              value={a.notes}
              onChange={(e) => set('notes', e.target.value)}
              placeholder="e.g. Karapakkam, Chennai."
            />
          </Field>

          <Field label="Attention" className="sm:col-span-2">
            <Input
              value={a.serialNo}
              onChange={(e) => set('serialNo', e.target.value)}
              placeholder="e.g. Mr. Karunamoorthy.A.E - Chief BME"
            />
          </Field>

          <Field
            label="Equipment (catalogue)"
            hint="Search and pick one or more products — each selection adds a line below."
            className="sm:col-span-2"
          >
            <SearchSelect
              value=""
              onChange={(id) => {
                const p = products.find((x) => x.id === id)
                if (!p) return
                setA((x) => {
                  const lines = x.equipment
                    .split('\n')
                    .map((s) => s.trim())
                    .filter(Boolean)
                  const entry = `${p.name.trim()} - 1 ${p.unit || 'No'}`
                  if (!lines.some((s) => s.toLowerCase().startsWith(p.name.trim().toLowerCase()))) {
                    lines.push(entry)
                  }
                  return {
                    ...x,
                    productId: x.productId ?? p.id,
                    equipment: lines.join('\n'),
                  }
                })
              }}
              options={products
                .filter((p) => p.active)
                .map((p) => ({
                  value: p.id,
                  label: p.hsn ? `${p.name} (${p.hsn})` : p.name,
                }))}
              placeholder="Search and add equipment from catalogue…"
              searchPlaceholder="Search product…"
              emptyText="No matching product"
              allowClear={false}
            />
          </Field>

          <Field label="Equipment" hint="Edit or type additional equipment lines manually." className="sm:col-span-2">
            <TextArea
              rows={3}
              value={a.equipment}
              onChange={(e) => set('equipment', e.target.value)}
              placeholder={'IR 3HP Vaccum Pump - 1 No,\nXentech 5HP NL Air Compressor - 1 No'}
            />
          </Field>

          <Field label="Commencement of AMC" hint="dd.mm.yyyy">
            <Input value={a.startDate} onChange={(e) => setStart(e.target.value)} />
          </Field>

          <Field label="Date of expiry of AMC" hint="A year on, unless you change it.">
            <Input value={a.endDate} onChange={(e) => set('endDate', e.target.value)} />
          </Field>

          <Field label="Agreement value" hint="Leave blank if settled with the customer.">
            <Input
              value={a.amount === null ? '' : String(a.amount)}
              onChange={(e) =>
                set('amount', e.target.value.trim() === '' ? null : Number(e.target.value) || 0)
              }
              placeholder="e.g. 30000"
            />
          </Field>

          <Field label="Reminders">
            <Select
              value={a.active ? 'yes' : 'no'}
              onChange={(e) => set('active', e.target.value === 'yes')}
            >
              <option value="yes">Yes — remind before it lapses</option>
              <option value="no">No — stop reminding</option>
            </Select>
          </Field>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-4">
          {confirmDelete ? (
            <>
              <Button
                variant="danger"
                size="sm"
                onClick={async () => {
                  await deleteAmc(a.id)
                  onDone()
                }}
              >
                Yes, delete it
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>
                Cancel
              </Button>
            </>
          ) : (
            <button
              onClick={() => setConfirmDelete(true)}
              className="mr-auto text-[12.5px] font-semibold text-muted hover:text-clay"
            >
              Delete
            </button>
          )}
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="sm"
            onClick={async () => {
              await saveAmc(a)
              onDone()
            }}
          >
            Save
          </Button>
        </div>
      </div>
    </Modal>
  )
}
