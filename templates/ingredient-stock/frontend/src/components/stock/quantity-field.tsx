import { useQuery } from '@tanstack/react-query'
import type { Ingredient } from 'backend'

import { Select } from '@/components/form/select'
import { call } from '@/lib/api'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '@ui/input-group'

/** Every ingredient, for pickers and recipes. */
export function useIngredients() {
  return useQuery({ queryKey: ['ingredients'], queryFn: () => call('GET', '/api/ingredients') })
}

/** A number input with the ingredient's unit after it. */
export function QuantityInput({ id, value, unit, onChange, invalid }: { id?: string; value: string; unit: string | null; onChange: (value: string) => void; invalid?: boolean }) {
  return (
    <InputGroup>
      <InputGroupInput id={id} inputMode="decimal" value={value} aria-invalid={invalid || undefined} placeholder="0" onChange={(event) => onChange(event.target.value)} />
      {unit ? (
        <InputGroupAddon align="inline-end">
          <InputGroupText>{unit}</InputGroupText>
        </InputGroupAddon>
      ) : null}
    </InputGroup>
  )
}

export function IngredientSelect({
  ingredients,
  value,
  onChange,
  disabled,
  exclude = [],
}: {
  ingredients: Ingredient[]
  value: string | null
  onChange: (id: string | null) => void
  disabled?: boolean
  exclude?: string[]
}) {
  const options = ingredients
    .filter((ingredient) => ingredient.id === value || !exclude.includes(ingredient.id))
    .map((ingredient) => ({ value: ingredient.id, label: ingredient.name }))
  return (
    <Select
      searchable
      options={options}
      value={value}
      disabled={disabled}
      placeholder="Choose an ingredient"
      searchPlaceholder="Search ingredients"
      empty="No ingredients yet"
      onValueChange={(next) => onChange(typeof next === 'string' ? next : null)}
    />
  )
}
