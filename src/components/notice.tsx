import { X } from "lucide-react"
import { type ReactNode, useState } from "react"
import { Group, IconDisc } from "@/components/page"
import { Button } from "@/components/ui/button"

/** A suggestion that stays gone on this phone once it's closed. */
export function Notice({
	id,
	icon,
	title,
	action,
	children,
}: {
	id: string
	icon: ReactNode
	title: string
	action?: ReactNode
	children: ReactNode
}) {
	const [closed, setClosed] = useState(() => !!localStorage.getItem(`closed:${id}`))
	if (closed) return null

	return (
		<Group>
			<div className="flex items-start gap-3 py-3 pr-2 pl-4">
				<IconDisc className="bg-tint text-tint-foreground">{icon}</IconDisc>
				<div className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
					<div className="font-row text-[0.9375rem] leading-snug">{title}</div>
					<div className="font-detail text-sm text-muted-foreground">{children}</div>
					{action && <div className="mt-2">{action}</div>}
				</div>
				<Button
					type="button"
					variant="ghost"
					size="icon"
					aria-label="Close"
					className="text-muted-foreground"
					onClick={() => {
						localStorage.setItem(`closed:${id}`, "1")
						setClosed(true)
					}}
				>
					<X />
				</Button>
			</div>
		</Group>
	)
}
