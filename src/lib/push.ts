import { deletePushSubscription, getPushKey, savePushSubscription } from "@/lib/api"

const storageKey = (ledgerId: string) => `notify:${ledgerId}`

// iPhones only have this once the app is on the Home Screen
export const canPush =
	"serviceWorker" in navigator && "PushManager" in window && "Notification" in window

export const isPushOn = (ledgerId: string) =>
	canPush && Notification.permission === "granted" && !!localStorage.getItem(storageKey(ledgerId))

export async function turnOnPush(ledgerId: string, personId: string) {
	// Has to come first, because iPhones only allow asking right after a tap
	if ((await Notification.requestPermission()) !== "granted") {
		throw new Error("Notifications are blocked, allow them in your phone's settings")
	}

	await subscribe(ledgerId, personId)
	localStorage.setItem(storageKey(ledgerId), "1")
}

export async function turnOffPush(ledgerId: string) {
	const { pushManager } = await navigator.serviceWorker.ready
	const subscription = await pushManager.getSubscription()
	if (subscription) await deletePushSubscription(ledgerId, subscription.endpoint)
	localStorage.removeItem(storageKey(ledgerId))
}

/** Browsers replace subscriptions, and a new password or person makes the saved one wrong. */
export async function refreshPush(ledgerId: string, personId: string) {
	if (isPushOn(ledgerId)) await subscribe(ledgerId, personId).catch(console.error)
}

async function subscribe(ledgerId: string, personId: string) {
	const { pushManager } = await navigator.serviceWorker.ready
	const subscription =
		(await pushManager.getSubscription()) ??
		(await pushManager.subscribe({
			userVisibleOnly: true,
			applicationServerKey: await getPushKey(),
		}))

	const { endpoint, keys } = subscription.toJSON()
	await savePushSubscription(ledgerId, {
		endpoint: endpoint!,
		keys: { p256dh: keys!.p256dh!, auth: keys!.auth! },
		person_id: personId,
	})
}
