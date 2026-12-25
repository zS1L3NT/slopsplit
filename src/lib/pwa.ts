import { useSyncExternalStore } from "react"

// Chrome's own event, which TypeScript doesn't know
type InstallPrompt = Event & { prompt: () => Promise<{ outcome: "accepted" | "dismissed" }> }

export const isInstalled =
	matchMedia("(display-mode: standalone)").matches ||
	("standalone" in navigator && navigator.standalone === true)

// iPads say they're Macs, but no Mac has a touch screen
export const isIos =
	/iPhone|iPad|iPod/.test(navigator.userAgent) ||
	(navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1)

// Chrome fires this once, maybe before the page that shows the button has loaded
let installPrompt: InstallPrompt | null = null
const listeners = new Set<() => void>()
const setInstallPrompt = (prompt: InstallPrompt | null) => {
	installPrompt = prompt
	for (const listener of listeners) listener()
}
window.addEventListener("beforeinstallprompt", event => {
	event.preventDefault()
	setInstallPrompt(event as InstallPrompt)
})
window.addEventListener("appinstalled", () => setInstallPrompt(null))

/** Opens the browser's install dialog, or null when it doesn't offer one. */
export function useInstall() {
	const prompt = useSyncExternalStore(
		listener => {
			listeners.add(listener)
			return () => listeners.delete(listener)
		},
		() => installPrompt,
	)
	if (!prompt) return null

	return async () => {
		await prompt.prompt()
		// Each event only works once
		setInstallPrompt(null)
	}
}

// Built files have a hash in their name, so a new version always names different ones.
// There are none in development.
const assets = [...document.head.querySelectorAll('[src^="/assets/"], [href^="/assets/"]')].map(
	element => (element.getAttribute("src") ?? element.getAttribute("href"))!,
)

/** Whether the server has a newer version than the one running. */
export async function isOutdated() {
	const response = await fetch("/", { cache: "no-store" })
	const html = await response.text()
	// Wifi login pages and server errors aren't a new version
	if (!response.ok || !html.includes('<div id="root">')) return false

	return assets.some(asset => !html.includes(asset))
}
