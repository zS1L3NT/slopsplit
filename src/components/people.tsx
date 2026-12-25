import { ChevronsUpDown } from "lucide-react"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { cn } from "@/lib/utils"
import type { Person } from "~/schemas"

const AVATAR_STYLES = [
	"bg-[oklch(0.92_0.05_245)] text-[oklch(0.35_0.09_245)] dark:bg-[oklch(0.30_0.06_245)] dark:text-[oklch(0.88_0.07_245)]",
	"bg-[oklch(0.92_0.05_155)] text-[oklch(0.35_0.09_155)] dark:bg-[oklch(0.30_0.06_155)] dark:text-[oklch(0.88_0.07_155)]",
	"bg-[oklch(0.93_0.06_80)] text-[oklch(0.38_0.10_75)] dark:bg-[oklch(0.32_0.06_75)] dark:text-[oklch(0.88_0.08_80)]",
	"bg-[oklch(0.92_0.05_350)] text-[oklch(0.38_0.10_350)] dark:bg-[oklch(0.31_0.06_350)] dark:text-[oklch(0.88_0.07_350)]",
	"bg-[oklch(0.92_0.05_190)] text-[oklch(0.35_0.09_190)] dark:bg-[oklch(0.30_0.06_190)] dark:text-[oklch(0.88_0.07_190)]",
	"bg-[oklch(0.92_0.06_45)] text-[oklch(0.38_0.10_40)] dark:bg-[oklch(0.32_0.06_45)] dark:text-[oklch(0.88_0.08_45)]",
	"bg-[oklch(0.92_0.05_215)] text-[oklch(0.35_0.09_215)] dark:bg-[oklch(0.30_0.06_215)] dark:text-[oklch(0.88_0.07_215)]",
	"bg-[oklch(0.93_0.06_125)] text-[oklch(0.36_0.09_125)] dark:bg-[oklch(0.31_0.06_125)] dark:text-[oklch(0.88_0.07_125)]",
	"bg-[oklch(0.92_0.05_20)] text-[oklch(0.38_0.10_20)] dark:bg-[oklch(0.31_0.06_20)] dark:text-[oklch(0.88_0.07_20)]",
	"bg-[oklch(0.92_0.01_260)] text-[oklch(0.35_0.02_260)] dark:bg-[oklch(0.30_0.02_260)] dark:text-[oklch(0.86_0.02_260)]",
]

/** Takes everyone in the ledger, so that each person keeps their own color. */
export function PersonAvatar({
	people,
	id,
	size = "default",
	className,
}: {
	people: Person[]
	id: string
	size?: "xs" | "sm" | "default" | "lg"
	className?: string
}) {
	const index = people.findIndex(p => p.id === id)
	const name = people[index]?.name ?? "?"
	const words = name.trim().split(/\s+/).filter(Boolean)
	const initials =
		words
			.slice(0, 2)
			.map(w => [...w][0])
			.join("")
			.toUpperCase() || "?"

	const sizeClass = {
		xs: "size-5 text-[0.625rem]",
		sm: "size-7 text-xs",
		default: "size-9 text-[0.8125rem]",
		lg: "size-10 text-sm",
	}[size]

	return (
		<Avatar title={name} className={cn("after:border-0", sizeClass, className)}>
			<AvatarFallback
				className={cn(
					"font-pill-strong select-none",
					sizeClass,
					AVATAR_STYLES[Math.max(index, 0) % AVATAR_STYLES.length],
				)}
			>
				{initials}
			</AvatarFallback>
		</Avatar>
	)
}

/** Grouped form row backed by a native select so any group size stays one clean line. */
export function PersonSelect({
	people,
	value,
	onChange,
	label,
	me,
	placeholder = "Choose person",
	required,
}: {
	people: Person[]
	value: string
	onChange: (id: string) => void
	label: string
	me?: string
	placeholder?: string
	required?: boolean
}) {
	const selected = people.find(p => p.id === value)

	return (
		<div className="relative flex min-h-14 items-center justify-between gap-3 px-4 transition-colors duration-100 hover:bg-secondary/60 active:bg-secondary has-focus-visible:bg-secondary/60 has-focus-visible:ring-2 has-focus-visible:ring-ring/40 has-focus-visible:ring-inset">
			<span className="font-detail shrink-0 text-sm text-muted-foreground">{label}</span>
			<span className="flex min-w-0 items-center gap-2">
				{selected ? (
					<>
						<PersonAvatar people={people} id={selected.id} size="sm" />
						<span className="font-row truncate text-[0.9375rem]">
							{selected.id === me ? `${selected.name} (you)` : selected.name}
						</span>
					</>
				) : (
					<span className="font-detail text-[0.9375rem] text-muted-foreground">
						{placeholder}
					</span>
				)}
				<ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
			</span>
			<select
				aria-label={label}
				required={required}
				value={value}
				onChange={event => onChange(event.target.value)}
				className="absolute inset-0 size-full cursor-pointer opacity-0"
			>
				{!value && <option value="">{placeholder}</option>}
				{people.map(person => (
					<option key={person.id} value={person.id}>
						{person.id === me ? `${person.name} (you)` : person.name}
					</option>
				))}
			</select>
		</div>
	)
}
