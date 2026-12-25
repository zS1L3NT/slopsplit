import { QueryClientProvider } from "@tanstack/react-query"
import { ThemeProvider } from "next-themes"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { BrowserRouter } from "react-router"
import { App } from "@/app"
import { Pwa } from "@/components/pwa"
import { Toaster } from "@/components/ui/sonner"
import { queryClient } from "@/lib/api"
import "@/index.css"

// Pages set their own scroll position, and the browser would otherwise move it again
history.scrollRestoration = "manual"

createRoot(document.getElementById("root")!).render(
	<StrictMode>
		<ThemeProvider attribute="class">
			<QueryClientProvider client={queryClient}>
				<BrowserRouter>
					<App />
					<Pwa />
				</BrowserRouter>
			</QueryClientProvider>
			<Toaster
				position="top-center"
				mobileOffset={{ top: "calc(env(safe-area-inset-top, 0px) + 1rem)" }}
			/>
		</ThemeProvider>
	</StrictMode>,
)
