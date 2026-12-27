import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

/** Pill button with an inline switch track for toggling list filters. */
export function FilterToggle({
	checked,
	onChange,
	children,
	className,
}: {
	checked: boolean
	onChange: (checked: boolean) => void
	children: ReactNode
	className?: string
}) {
	return (
		<button
			type="button"
			role="switch"
			aria-checked={checked}
			onClick={() => onChange(!checked)}
			className={cn(
				"font-pill inline-flex h-9 shrink-0 items-center gap-2 rounded-full border pr-2 pl-3 text-[0.8125rem] whitespace-nowrap transition-[transform,background-color,border-color,color] duration-120 ease-[var(--ease-out)] outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 active:scale-[0.97]",
				checked
					? "border-tint-foreground/20 bg-tint text-tint-foreground"
					: "border-border bg-card text-muted-foreground hover:bg-secondary/70 hover:text-foreground",
				className,
			)}
		>
			<span>{children}</span>
			<span
				aria-hidden="true"
				className={cn(
					"relative inline-flex h-4.5 w-7.5 shrink-0 items-center rounded-full transition-colors duration-150 ease-[var(--ease-out)]",
					checked ? "bg-primary" : "bg-foreground/15 dark:bg-foreground/20",
				)}
			>
				<span
					className={cn(
						"size-3.5 rounded-full bg-white shadow-xs transition-transform duration-150 ease-[var(--ease-out)]",
						checked ? "translate-x-3.5" : "translate-x-0.5",
					)}
				/>
			</span>
		</button>
	)
}
