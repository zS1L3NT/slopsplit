import { useNavigate } from "react-router"

/** Goes back like the browser does, or to `fallback` when the page was opened directly. */
export function useGoBack(fallback: string) {
	const navigate = useNavigate()

	return () =>
		window.history.state?.idx > 0 ? navigate(-1) : navigate(fallback, { replace: true })
}
