type Keys = { public_key: string; private_key: string }
type Subscription = { endpoint: string; p256dh: string; auth: string }

const RECORD_SIZE = 4096
const DAY = 60 * 60 * 24

const utf8 = new TextEncoder()

export async function newPushKeys(): Promise<Keys> {
	const { publicKey, privateKey } = (await crypto.subtle.generateKey(
		{ name: "ECDSA", namedCurve: "P-256" },
		true,
		["sign", "verify"],
	)) as CryptoKeyPair

	return {
		public_key: encode(await rawKey(publicKey)),
		private_key: JSON.stringify(await crypto.subtle.exportKey("jwk", privateKey)),
	}
}

/** `contact` is a URL that push services could reach the sender through. */
export async function sendPush(
	subscription: Subscription,
	keys: Keys,
	contact: string,
	payload: string,
) {
	return fetch(subscription.endpoint, {
		method: "POST",
		headers: {
			authorization: `vapid t=${await signToken(subscription.endpoint, keys, contact)}, k=${keys.public_key}`,
			"content-encoding": "aes128gcm",
			"content-type": "application/octet-stream",
			ttl: `${DAY}`,
			urgency: "high",
		},
		body: await encrypt(subscription, payload),
	})
}

/** Encrypts for one browser, so the push service can't read it (RFC 8291). */
export async function encrypt({ p256dh, auth }: Omit<Subscription, "endpoint">, payload: string) {
	const curve = { name: "ECDH", namedCurve: "P-256" }
	const theirRaw = decode(p256dh)
	const theirKey = await crypto.subtle.importKey("raw", theirRaw, curve, false, [])
	const ours = (await crypto.subtle.generateKey(curve, true, ["deriveBits"])) as CryptoKeyPair
	const ourRaw = await rawKey(ours.publicKey)

	// Kept in a variable because Cloudflare's types wrongly call this field `$public`
	const algorithm = { name: "ECDH", public: theirKey }
	const shared = await crypto.subtle.deriveBits(algorithm, ours.privateKey, 256)
	const secret = await hkdf(
		new Uint8Array(shared),
		decode(auth),
		join(utf8.encode("WebPush: info\0"), theirRaw, ourRaw),
		32,
	)
	const salt = crypto.getRandomValues(new Uint8Array(16))
	const key = await crypto.subtle.importKey(
		"raw",
		await hkdf(secret, salt, utf8.encode("Content-Encoding: aes128gcm\0"), 16),
		"AES-GCM",
		false,
		["encrypt"],
	)
	const iv = await hkdf(secret, salt, utf8.encode("Content-Encoding: nonce\0"), 12)

	// The 2 ends the padding and marks the last record
	const text = join(utf8.encode(payload), new Uint8Array([2]))
	const size = new Uint8Array(4)
	new DataView(size.buffer).setUint32(0, RECORD_SIZE)
	return join(
		salt,
		size,
		new Uint8Array([ourRaw.length]),
		ourRaw,
		new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, text)),
	)
}

/** Proves to the push service that this app made the subscription (RFC 8292). */
async function signToken(endpoint: string, keys: Keys, contact: string) {
	const key = await crypto.subtle.importKey(
		"jwk",
		JSON.parse(keys.private_key),
		{ name: "ECDSA", namedCurve: "P-256" },
		false,
		["sign"],
	)
	const claims = {
		aud: new URL(endpoint).origin,
		exp: Math.floor(Date.now() / 1000) + DAY / 2,
		sub: contact,
	}
	const token = [{ typ: "JWT", alg: "ES256" }, claims]
		.map(part => encode(utf8.encode(JSON.stringify(part))))
		.join(".")
	const signature = await crypto.subtle.sign(
		{ name: "ECDSA", hash: "SHA-256" },
		key,
		utf8.encode(token),
	)
	return `${token}.${encode(new Uint8Array(signature))}`
}

async function hkdf(
	secret: Uint8Array<ArrayBuffer>,
	salt: Uint8Array<ArrayBuffer>,
	info: Uint8Array<ArrayBuffer>,
	length: number,
) {
	const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"])
	return new Uint8Array(
		await crypto.subtle.deriveBits(
			{ name: "HKDF", hash: "SHA-256", salt, info },
			key,
			length * 8,
		),
	)
}

async function rawKey(key: CryptoKey) {
	return new Uint8Array((await crypto.subtle.exportKey("raw", key)) as ArrayBuffer)
}

function join(...parts: Uint8Array[]) {
	const joined = new Uint8Array(parts.reduce((acc, p) => acc + p.length, 0))
	let offset = 0
	for (const part of parts) {
		joined.set(part, offset)
		offset += part.length
	}
	return joined
}

// Uint8Array.fromBase64 would do, but the tests run on a Node without it
function encode(bytes: Uint8Array) {
	return btoa(String.fromCharCode(...bytes))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replaceAll("=", "")
}

function decode(text: string) {
	return Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), c =>
		c.charCodeAt(0),
	)
}
