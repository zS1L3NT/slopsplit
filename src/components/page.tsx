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
	hideHeader,
	preserveScroll,
	className,
	children,
}: {
	title?: ReactNode
	back?: string
	action?: ReactNode
	hideHeader?: boolean
	preserveScroll?: boolean
	className?: string
	children: ReactNode
}) {
	const goBack = useGoBack(back ?? "/")

	// The braces matter: Chrome's scrollTo returns a promise, which React would call as a cleanup
	useLayoutEffect(() => {
		if (!preserveScroll) window.scrollTo(0, 0)
	}, [preserveScroll])

	return (
		<div className="mx-auto flex min-h-dvh w-full max-w-lg flex-col">
			{!hideHeader && (
				<header className="pt-safe sticky top-0 z-20 bg-background/90 backdrop-blur-md">
					<div className="grid h-13 grid-cols-[2.5rem_1fr_2.5rem] items-center gap-2 px-3">
						{back ? (
							<Button variant="ghost" size="icon" aria-label="Back" onClick={goBack}>
								<ChevronLeft className="size-5" />
							</Button>
						) : (
							<span />
						)}
						<div className="font-section min-w-0 truncate text-center text-[1rem]">
							{title}
						</div>
						<div className="flex justify-end">{action}</div>
					</div>
				</header>
			)}
			<main className={cn("flex flex-1 flex-col gap-6 px-4 pt-2 pb-8", className)}>
				{children}
			</main>
		</div>
	)
}

export function Section({
	title,
	subtle,
	children,
}: {
	title: string
	subtle?: boolean
	children: ReactNode
}) {
	return (
		<section className="flex flex-col gap-2">
			<h2
				className={
					subtle
						? "font-detail px-0.5 text-[0.875rem] text-muted-foreground"
						: "font-section px-0.5 text-[1.0625rem] leading-6 text-foreground"
				}
			>
				{title}
			</h2>
			{children}
		</section>
	)
}

/** White rounded grouped card on the grey canvas. Children separate with inset hairlines. */
export function Group({
	inset = "disc",
	className,
	children,
}: {
	inset?: "disc" | "flush"
	className?: string
	children: ReactNode
}) {
	return (
		<div
			className={cn(
				"overflow-hidden rounded-[20px] bg-card",
				inset === "disc"
					? "[&>*+*]:relative [&>*+*]:before:pointer-events-none [&>*+*]:before:absolute [&>*+*]:before:top-0 [&>*+*]:before:right-4 [&>*+*]:before:left-[4.25rem] [&>*+*]:before:h-px [&>*+*]:before:bg-border"
					: "[&>*+*]:relative [&>*+*]:before:pointer-events-none [&>*+*]:before:absolute [&>*+*]:before:top-0 [&>*+*]:before:right-4 [&>*+*]:before:left-4 [&>*+*]:before:h-px [&>*+*]:before:bg-border",
				className,
			)}
		>
			{children}
		</div>
	)
}

export function IconDisc({ className, children }: { className?: string; children: ReactNode }) {
	return (
		<span
			className={cn(
				"grid size-10 shrink-0 place-items-center rounded-full bg-secondary text-xl leading-none select-none",
				className,
			)}
		>
			{children}
		</span>
	)
}

export function Loading() {
	return (
		<div className="grid min-h-dvh place-items-center">
			<Spinner className="size-6 text-muted-foreground" />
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
			<Button variant="secondary" onClick={() => location.assign("/")}>
				Go to ledgers
			</Button>
		</Empty>
	)
}
