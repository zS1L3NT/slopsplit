// Low because the free Workers plan allows 10 ms of CPU, and 100,000 took about 20 ms.
// Saved passwords only match with the number they were made with, so changing it locks them all.
const ITERATIONS = 20_000

const encode = (text: string) => new TextEncoder().encode(text)

export async function hashPassword(
	password: string,
	salt = crypto.getRandomValues(new Uint8Array(16)),
) {
	const key = await crypto.subtle.importKey("raw", encode(password), "PBKDF2", false, [
		"deriveBits",
	])
	const bits = await crypto.subtle.deriveBits(
		{ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS },
		key,
		256,
	)
	return `${salt.toBase64()}.${new Uint8Array(bits).toBase64()}`
}

export async function checkPassword(password: string, hash: string) {
	const given = await hashPassword(password, Uint8Array.fromBase64(hash.split(".")[0]!))
	return crypto.subtle.timingSafeEqual(encode(given), encode(hash))
}

export const newAccessKey = () => crypto.getRandomValues(new Uint8Array(32)).toHex()

/** Keyring secrets are long and random, so one unsalted hash is enough to keep them out of the database. */
export const hashKey = async (key: string) =>
	new Uint8Array(await crypto.subtle.digest("SHA-256", encode(key))).toHex()
