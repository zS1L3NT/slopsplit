import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { CURRENCY_CODES, type Currency } from "~/money"

export function CurrencySelect({
	id,
	value,
	onChange,
	first,
	disabled,
	className,
}: {
	id?: string
	value: Currency
	onChange: (currency: Currency) => void
	first?: Currency
	disabled?: boolean
	className?: string
}) {
	return (
		<NativeSelect
			id={id}
			aria-label="Currency"
			className={className}
			value={value}
			onChange={event => onChange(event.target.value as Currency)}
			disabled={disabled}
		>
			{[...new Set([first ?? value, ...CURRENCY_CODES])].map(code => (
				<NativeSelectOption key={code} value={code}>
					{code}
				</NativeSelectOption>
			))}
		</NativeSelect>
	)
}
