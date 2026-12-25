import { useMutation } from "@tanstack/react-query"
import { useState } from "react"
import { Page } from "@/components/page"
import { SubmitButton } from "@/components/submit-button"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { unlockLedger } from "@/lib/api"

export function Unlock({ ledgerId }: { ledgerId: string }) {
	const [password, setPassword] = useState("")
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
				<img src="/favicon.svg" alt="" className="size-14" />
				<div className="flex flex-col gap-1">
					<h1 className="text-2xl font-semibold">Open this ledger</h1>
					<p className="text-muted-foreground">
						Ask whoever sent you the link for its password.
					</p>
				</div>
				<Field data-invalid={unlock.isError}>
					<FieldLabel htmlFor="password">Password</FieldLabel>
					<Input
						id="password"
						type="password"
						autoComplete="current-password"
						required
						aria-invalid={unlock.isError}
						value={password}
						onChange={event => setPassword(event.target.value)}
					/>
					{unlock.error && <FieldError>{unlock.error.message}</FieldError>}
				</Field>
				<SubmitButton pending={unlock.isPending}>Continue</SubmitButton>
			</form>
		</Page>
	)
}
