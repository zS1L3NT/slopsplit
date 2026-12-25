import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"

export function SubmitButton({ pending, children }: { pending: boolean; children: string }) {
	return (
		<div className="sticky bottom-0 -mb-4 bg-background pt-2 pb-4">
			<Button type="submit" size="lg" disabled={pending} className="w-full text-base">
				{pending && <Spinner />}
				{children}
			</Button>
		</div>
	)
}
