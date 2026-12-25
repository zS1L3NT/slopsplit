import { RadioGroup } from "radix-ui"
import { cn } from "@/lib/utils"

export function SegmentedControl<T extends string>({
	value,
	onChange,
	options,
	label,
	className,
}: {
	value: T
	onChange: (value: T) => void
	options: readonly { value: T; label: string }[]
	label: string
	className?: string
}) {
	return (
		<RadioGroup.Root
			aria-label={label}
			orientation="horizontal"
			value={value}
			onValueChange={next => onChange(next as T)}
			className={cn(
				"grid rounded-xl bg-secondary p-1 dark:bg-card",
				options.length === 2 ? "grid-cols-2" : "grid-cols-3",
				className,
			)}
		>
			{options.map(option => (
				<RadioGroup.Item
					key={option.value}
					value={option.value}
					className="font-detail h-9 rounded-[9px] text-sm text-muted-foreground transition-[background-color,color,transform] duration-140 ease-[var(--ease-out)] outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/40 active:scale-[0.98] data-[state=checked]:font-pill-strong data-[state=checked]:bg-card data-[state=checked]:text-foreground data-[state=checked]:shadow-2xs dark:data-[state=checked]:bg-[#2c2c30]"
				>
					{option.label}
				</RadioGroup.Item>
			))}
		</RadioGroup.Root>
	)
}
