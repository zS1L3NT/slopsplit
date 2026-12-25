import { cn } from "@/lib/utils"
import { CURRENCIES, type Currency, formatMoney } from "~/money"

/** Hero balance figure with smaller, lighter decimal cents and auto size step-down. */
export function HeroMoney({
	amount,
	currency,
	size = "lg",
}: {
	amount: number
	currency: Currency
	size?: "lg" | "md"
}) {
	const text = formatMoney(Math.abs(amount), currency)
	const decimals = CURRENCIES[currency]

	const dotIndex = decimals > 0 ? text.lastIndexOf(".") : -1
	const whole = dotIndex === -1 ? text : text.slice(0, dotIndex)
	const fraction = dotIndex === -1 ? "" : text.slice(dotIndex)

	const len = text.length
	const sizeClass =
		size === "md"
			? len > 13
				? "text-2xl leading-tight"
				: "text-[2rem] leading-[2.375rem]"
			: len > 13
				? "text-[1.75rem] leading-[2.125rem]"
				: len > 9
					? "text-[2.25rem] leading-[2.625rem]"
					: "text-[2.75rem] leading-[3rem]"

	const centsClass =
		size === "md"
			? len > 13
				? "text-base"
				: "text-[1.375rem]"
			: len > 13
				? "text-lg"
				: len > 9
					? "text-2xl"
					: "text-[1.75rem]"

	return (
		<span className={cn("font-hero tnum", sizeClass)}>
			{whole}
			{fraction && (
				<span className={cn("font-cents text-muted-foreground", centsClass)}>
					{fraction}
				</span>
			)}
		</span>
	)
}
