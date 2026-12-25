import { Link2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

export function CopyLinkButton({ ledgerId, className }: { ledgerId: string; className?: string }) {
	return (
		<Button
			type="button"
			variant="tint"
			className={cn(className)}
			onClick={() =>
				navigator.clipboard.writeText(`${location.origin}/ledgers/${ledgerId}`).then(
					() => toast.success("Link copied"),
					() => toast.error("Couldn't copy the link, copy it from the address bar"),
				)
			}
		>
			<Link2 /> Copy link
		</Button>
	)
}
