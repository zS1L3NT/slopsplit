import { ChevronLeft } from "lucide-react"
import { type ReactNode, useLayoutEffect } from "react"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { Spinner } from "@/components/ui/spinner"
import { useGoBack } from "@/lib/use-go-back"
import { cn } from "@/lib/utils"

export function Page({
	title,
	back,
	action,
	className,
	children,
}: {
	title: ReactNode
	back?: string
	action?: ReactNode
	className?: string
	children: ReactNode
}) {
	const goBack = useGoBack(back ?? "/")

	// The braces matter: Chrome's scrollTo returns a promise, which React would call as a cleanup
	useLayoutEffect(() => {
		window.scrollTo(0, 0)
	}, [])

	return (
		<div className="mx-auto flex min-h-dvh w-full max-w-lg flex-col">
			<header className="sticky top-0 z-20 grid grid-cols-[2.5rem_1fr_2.5rem] items-center gap-2 bg-background px-3 py-2">
				{back ? (
					<Button variant="ghost" size="icon" aria-label="Back" onClick={goBack}>
						<ChevronLeft className="size-5" />
					</Button>
				) : (
					<span />
				)}
				<div className="min-w-0 truncate text-center font-medium">{title}</div>
				{action}
			</header>
			<main className={cn("flex flex-1 flex-col gap-6 px-4 pt-2 pb-8", className)}>
				{children}
			</main>
		</div>
	)
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
	return (
		<section className="flex flex-col gap-2">
			<h2 className="text-sm font-medium text-muted-foreground">{title}</h2>
			{children}
		</section>
	)
}

export function Loading() {
	return (
		<div className="grid min-h-dvh place-items-center">
			<Spinner className="size-6" />
		</div>
	)
}

export function LoadError({ error }: { error: Error }) {
	return (
		<Empty className="min-h-dvh">
			<EmptyHeader>
				<EmptyTitle>Couldn't load this</EmptyTitle>
				<EmptyDescription>{error.message}</EmptyDescription>
			</EmptyHeader>
			<Button variant="outline" onClick={() => location.assign("/")}>
				Go to ledgers
			</Button>
		</Empty>
	)
}
