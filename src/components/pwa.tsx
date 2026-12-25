import { useQuery } from "@tanstack/react-query"
import { useEffect } from "react"
import { useNavigate } from "react-router"
import { toast } from "sonner"
import { queryClient } from "@/lib/api"
import { isOutdated } from "@/lib/pwa"

/** Offers new versions, and opens what a tapped notification is about. */
export function Pwa() {
	const navigate = useNavigate()
	// Also checks whenever the app comes back to the front
	const { data: outdated } = useQuery({
		queryKey: ["outdated"],
		queryFn: isOutdated,
		refetchInterval: 5 * 60 * 1000,
	})

	useEffect(() => {
		if (!outdated) return
		toast("A new version is ready", {
			id: "update",
			duration: Number.POSITIVE_INFINITY,
			action: { label: "Update", onClick: () => location.reload() },
		})
	}, [outdated])

	useEffect(() => {
		if (!("serviceWorker" in navigator)) return
		navigator.serviceWorker.register("/sw.js").catch(console.error)

		const open = async ({ data }: MessageEvent<{ url: string }>) => {
			// Pages leave when their entry isn't in the ledger, so it has to be loaded first
			await queryClient.refetchQueries({ queryKey: ["ledgers"], type: "all" })
			await navigate(data.url)
		}
		navigator.serviceWorker.addEventListener("message", open)
		return () => navigator.serviceWorker.removeEventListener("message", open)
	}, [navigate])

	return null
}
