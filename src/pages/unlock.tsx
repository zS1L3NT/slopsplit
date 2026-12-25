import { useMutation } from "@tanstack/react-query"
import { Eye, EyeOff, Lock } from "lucide-react"
import { useState } from "react"
import { IconDisc, Page } from "@/components/page"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { unlockLedger } from "@/lib/api"

export function Unlock({ ledgerId }: { ledgerId: string }) {
	const [password, setPassword] = useState("")
	const [visible, setVisible] = useState(false)
	const unlock = useMutation({ mutationFn: () => unlockLedger(ledgerId, password) })

	return (
		<Page title="" back="/">
			<form
				className="mx-auto flex w-full max-w-xs flex-1 flex-col justify-center gap-6"
				onSubmit={event => {
					event.preventDefault()
					unlock.mutate()
				}}
			>
				<div className="flex flex-col items-start gap-2">
					<IconDisc className="size-14 bg-tint text-tint-foreground">
						<Lock className="size-6" />
					</IconDisc>
					<h1 className="font-title mt-1 text-2xl">Open this ledger</h1>
					<p className="font-detail text-sm text-muted-foreground">
						Ask whoever sent you the link for its password.
					</p>
				</div>
				<Field data-invalid={unlock.isError}>
					<FieldLabel htmlFor="password">Password</FieldLabel>
					<div className="relative">
						<Input
							id="password"
							type={visible ? "text" : "password"}
							autoComplete="current-password"
							placeholder="Ledger password"
							required
							aria-invalid={unlock.isError}
							className="pr-11"
							value={password}
							onChange={event => {
								setPassword(event.target.value)
								if (unlock.isError) unlock.reset()
							}}
						/>
						<Button
							type="button"
							variant="ghost"
							size="icon"
							aria-label={visible ? "Hide password" : "Show password"}
							className="absolute top-0.5 right-0.5 text-muted-foreground"
							onClick={() => setVisible(v => !v)}
						>
							{visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
						</Button>
					</div>
					{unlock.error && <FieldError>{unlock.error.message}</FieldError>}
				</Field>
				<Button type="submit" size="lg" disabled={unlock.isPending} className="w-full">
					{unlock.isPending && <Spinner />}
					Open ledger
				</Button>
			</form>
		</Page>
	)
}
