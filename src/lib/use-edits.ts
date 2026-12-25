import { useState } from "react"

/**
 * Form values that follow `saved` as it updates, except for the ones that were edited. A form that
 * copied them once would go out of date while it's open, and then save the old values back.
 */
export function useEdits<T extends object>(saved: T) {
	const [edits, setEdits] = useState<Partial<T>>({})

	const update = (changes: Partial<T>) =>
		setEdits(
			prev =>
				Object.fromEntries(
					Object.entries({ ...prev, ...changes }).filter(
						([key, value]) => value !== saved[key as keyof T],
					),
				) as Partial<T>,
		)

	return [{ ...saved, ...edits }, update] as const
}
