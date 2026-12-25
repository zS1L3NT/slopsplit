const MAX_LENGTH = 900_000

/** Shrinks a photo to a base64 JPEG that fits in one database row. */
export async function compressImage(file: File) {
	const bitmap = await createImageBitmap(file).catch(() => {
		throw new Error("That photo can't be opened, try another one")
	})

	for (const [size, quality] of [
		[1600, 0.8],
		[1600, 0.6],
		[1200, 0.6],
		[800, 0.5],
	] as const) {
		const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height))
		const canvas = document.createElement("canvas")
		canvas.width = Math.round(bitmap.width * scale)
		canvas.height = Math.round(bitmap.height * scale)

		const context = canvas.getContext("2d")!
		context.fillStyle = "white"
		context.fillRect(0, 0, canvas.width, canvas.height)
		context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)

		const data = canvas.toDataURL("image/jpeg", quality).split(",")[1]!
		if (data.length <= MAX_LENGTH) return data
	}

	throw new Error("That photo is too large")
}
