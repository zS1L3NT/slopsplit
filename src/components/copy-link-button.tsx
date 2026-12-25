import { Link2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"

export function CopyLinkButton({ ledgerId }: { ledgerId: string }) {
	return (
		<Button
			type="button"
			variant="outline"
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
