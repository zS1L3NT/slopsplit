import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { cn } from "@/lib/utils"
import { CURRENCY_CODES, type Currency } from "~/money"

export function CurrencySelect({
	id,
	value,
	onChange,
	first,
	disabled,
	size,
	className,
}: {
	id?: string
	value: Currency
	onChange: (currency: Currency) => void
	first?: Currency
	disabled?: boolean
	size?: "sm" | "default"
	className?: string
}) {
	return (
		<NativeSelect
			id={id}
			aria-label="Currency"
			size={size}
			className={cn("[&_select]:font-code", className)}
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
