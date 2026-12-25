// Only shows notifications. It caches nothing, so a reload always gets the newest version.
self.addEventListener("install", () => self.skipWaiting())
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()))

self.addEventListener("push", event => {
	const { title, body, url, tag } = event.data.json()

	event.waitUntil(
		self.registration.showNotification(title, {
			body,
			icon: "/icons/icon-192.png",
			badge: "/icons/badge-96.png",
			data: { url },
			// Newer news about an entry replaces the older one, and still alerts
			...(tag && { tag, renotify: true }),
		}),
	)
})

self.addEventListener("notificationclick", event => {
	event.notification.close()
	const { url } = event.notification.data

	event.waitUntil(
		self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async windows => {
			const [client] = windows
			if (!client) return self.clients.openWindow(url)

			await client.focus()
			client.postMessage({ url })
		}),
	)
})
