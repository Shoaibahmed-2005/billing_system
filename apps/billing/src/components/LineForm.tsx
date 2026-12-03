import { useState } from 'react'
import type { Product, InvoiceItem } from '@naveen/shared/types'
import { unitChoices } from '@naveen/shared/units'
import { Button, Field, Input, Modal, Select } from '@naveen/shared/ui'

/**
 * What goes on the bill when a part is tapped in the catalogue.
 *
 * Tapping used to put the line straight on with a quantity of one and the
 * catalogue's rate, and both were then corrected further down the page. That
 * works when the catalogue rate is the rate. It stopped working when the
 * firm loaded their own parts list with every price at zero — the rate is
 * settled per job, and a line always had to be edited after being added.
 *
 * So the three things that change per job are asked for at the moment of
 * adding: how many, in what, and at what rate. The fields further down the
 * page stay exactly as they were; this is a quicker way in, not a
 * replacement.
 */
export default function LineForm({
  product,
  existing,
  onAdd,
  onClose,
}: {
  product: Product
  /** the line already on the bill for this product, if there is one */
  existing: InvoiceItem | null
  onAdd: (values: { qty: number; unit: string; rate: number }) => void
  onClose: () => void
}) {
  const isService = product.kind === 'service'

  /*
    Opened on something already on the bill, the form shows what is on the
    bill rather than what is in the catalogue — otherwise pressing Update
    would quietly undo a rate that had been agreed and typed in.
  */
  const [qty, setQty] = useState(String(existing?.qty ?? 1))
  const [unit, setUnit] = useState(existing?.unit ?? product.unit ?? 'No')
  const [rate, setRate] = useState(String(existing?.rate ?? product.rate ?? 0))

  const submit = () => {
    const n = Number(qty)
    const r = Number(rate)
    onAdd({
      // a blank or nonsense quantity means one, which is what tapping meant before
      qty: isService ? 1 : Number.isFinite(n) && n > 0 ? n : 1,
      unit: unit.trim(),
      rate: Number.isFinite(r) && r >= 0 ? r : 0,
    })
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={product.name}
      subtitle={
        existing
          ? 'Already on this bill — change it here, or close and leave it as it is.'
          : `HSN ${product.hsn} · GST ${product.gstRate}%`
      }
      width="max-w-md"
    >
      <div className="space-y-4">
        {isService ? (
          <Field label="Amount" hint="A service is one line, with no quantity.">
            <Input
              type="number"
              inputMode="decimal"
              min={0}
              step="any"
              autoFocus
              value={rate}
              onChange={(e) => setRate(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && submit()}
            />
          </Field>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Quantity">
              <Input
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                autoFocus
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && submit()}
              />
            </Field>
            <Field label="Unit">
              <Select value={unit} onChange={(e) => setUnit(e.target.value)}>
                {unitChoices(existing?.unit ?? product.unit).map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="col-span-2">
              <Field label="Rate" hint="Per unit, before GST.">
                <Input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="any"
                  value={rate}
                  onChange={(e) => setRate(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && submit()}
                />
              </Field>
            </div>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-line pt-4">
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" onClick={submit}>
            {existing ? 'Update line' : 'Add to bill'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
