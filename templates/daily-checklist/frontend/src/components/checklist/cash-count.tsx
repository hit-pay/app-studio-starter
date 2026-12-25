import { Field, FieldDescription, FieldLabel } from '@ui/field'
import { Input } from '@ui/input'

/** The cash counted in the drawer when closing. */
export function CashCount({ counted, onCountedChange }: { counted: string; onCountedChange: (value: string) => void }) {
  const amount = Number(counted)

  return (
    <Field className="max-w-xs">
      <FieldLabel htmlFor="cash-counted">Cash counted</FieldLabel>
      <Input
        id="cash-counted"
        inputMode="decimal"
        placeholder="0.00"
        value={counted}
        aria-invalid={counted.trim() !== '' && (!Number.isFinite(amount) || amount < 0)}
        onChange={(event) => onCountedChange(event.target.value)}
      />
      <FieldDescription>Count the cash in the drawer before completing.</FieldDescription>
    </Field>
  )
}
