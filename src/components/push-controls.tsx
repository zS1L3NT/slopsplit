import { useMutation } from "@tanstack/react-query"
import { Bell, BellOff } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { Notice } from "@/components/notice"
import { Button } from "@/components/ui/button"
import { canPush, isPushOn, turnOffPush, turnOnPush } from "@/lib/push"
import { isInstalled, isIos } from "@/lib/pwa"

function usePush(ledgerId: string, me: string) {
	const [on, setOn] = useState(() => isPushOn(ledgerId))
	const toggle = useMutation({
		mutationFn: () => (on ? turnOffPush(ledgerId) : turnOnPush(ledgerId, me)),
		onSuccess: () => {
			setOn(!on)
			toast.success(on ? "Notifications are off" : "Notifications are on")
		},
		onError: error => toast.error(error.message),
	})

	return { on, toggle }
}

/** A row in the ledger's settings. */
export function PushRow({ ledgerId, me }: { ledgerId: string; me: string }) {
	const { on, toggle } = usePush(ledgerId, me)

	if (!canPush) {
		if (!isIos || isInstalled) return null
		return (
			<p className="font-detail px-4 py-3 text-sm text-muted-foreground">
				For notifications, tap Share, then Add to Home Screen, and turn them on there.
			</p>
		)
	}

	return (
		<button
			type="button"
			disabled={toggle.isPending}
			className="font-row flex min-h-14 w-full items-center justify-between gap-3 px-4 text-[0.9375rem] text-tint-foreground transition-colors duration-100 hover:bg-secondary/60 active:bg-secondary disabled:opacity-50"
			onClick={() => toggle.mutate()}
		>
			<span>{on ? "Turn off notifications" : "Turn on notifications"}</span>
			{on ? <BellOff className="size-4 shrink-0" /> : <Bell className="size-4 shrink-0" />}
		</button>
	)
}

/** Suggests notifications inside the installed app. Browser tabs only get the settings row. */
export function PushNotice({ ledgerId, me }: { ledgerId: string; me: string }) {
	const { on, toggle } = usePush(ledgerId, me)
	if (!isInstalled || !canPush || on || Notification.permission === "denied") return null

	return (
		<Notice
			id={`notify:${ledgerId}`}
			icon={<Bell className="size-5" />}
			title="Know when something changes"
			action={
				<Button
					variant="tint"
					size="sm"
					disabled={toggle.isPending}
					onClick={() => toggle.mutate()}
				>
					Turn on notifications
				</Button>
			}
		>
			Get told when friends add, change or delete something, or mark a settlement as paid.
		</Notice>
	)
}
