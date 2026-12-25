import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"

export function SubmitButton({ pending, children }: { pending: boolean; children: string }) {
	return (
		<div className="pb-safe sticky bottom-0 -mx-4 -mb-8 bg-background/95 px-4 pt-3 backdrop-blur-sm">
			<Button type="submit" size="lg" disabled={pending} className="w-full">
				{pending && <Spinner />}
				{children}
			</Button>
		</div>
	)
}
