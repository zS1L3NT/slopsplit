import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { cn } from "@/lib/utils"
import type { Person } from "~/schemas"

const COLORS = [
	"bg-violet-600",
	"bg-emerald-600",
	"bg-orange-600",
	"bg-sky-600",
	"bg-pink-600",
	"bg-amber-700",
	"bg-teal-600",
	"bg-red-600",
	"bg-indigo-500",
	"bg-lime-700",
]

/** Takes everyone in the ledger, so that each person keeps their own color. */
export function PersonAvatar({
	people,
	id,
	size,
}: {
	people: Person[]
	id: string
	size?: "xs" | "sm" | "default" | "lg"
}) {
	const index = people.findIndex(p => p.id === id)
	const name = people[index]?.name ?? "?"
	const words = name.split(/\s+/)

	return (
		<Avatar
			size={size === "xs" ? "sm" : size}
			title={name}
			className={cn(size === "xs" && "size-4!")}
		>
			<AvatarFallback
				className={cn(
					"font-medium text-white group-data-[size=sm]/avatar:text-[0.625rem]",
					size === "xs" && "text-[0.5rem]!",
					COLORS[index % COLORS.length],
				)}
			>
				{words
					.slice(0, 2)
					.map(w => [...w][0])
					.join("")
					.toUpperCase()}
			</AvatarFallback>
		</Avatar>
	)
}

export function PeopleStack({
	people,
	ids,
	size = "sm",
	max = 5,
}: {
	people: Person[]
	ids: string[]
	size?: "xs" | "sm"
	max?: number
}) {
	const shown = ids.length > max ? ids.slice(0, max - 1) : ids

	return (
		<span className="flex shrink-0 items-center gap-0.5">
			{shown.map(id => (
				<PersonAvatar key={id} people={people} id={id} size={size} />
			))}
			{ids.length > shown.length && (
				<span className="text-xs text-muted-foreground">+{ids.length - shown.length}</span>
			)}
		</span>
	)
}

export function PersonPicker({
	people,
	value,
	onChange,
	label,
}: {
	people: Person[]
	value: string
	onChange: (id: string) => void
	label: string
}) {
	return (
		<ToggleGroup
			type="single"
			variant="outline"
			className="w-full flex-wrap"
			aria-label={label}
			value={value}
			onValueChange={id => id && onChange(id)}
		>
			{people.map(person => (
				<ToggleGroupItem
					key={person.id}
					value={person.id}
					className="max-w-full rounded-full pr-3 pl-1.5 data-[state=on]:border-primary data-[state=on]:bg-primary/15"
				>
					<PersonAvatar people={people} id={person.id} size="sm" />
					<span className="truncate">{person.name}</span>
				</ToggleGroupItem>
			))}
		</ToggleGroup>
	)
}
