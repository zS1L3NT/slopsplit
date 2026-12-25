import { expect, test } from "vitest"
import { encrypt } from "./web-push"

// The example in RFC 8291, section 5
const P256DH =
	"BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"
const PRIVATE = "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94"
const AUTH = "BTBZMqHH6r4Tts7J_aSIgg"
const MESSAGE =
	"DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml" +
	"mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT" +
	"pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"

// Reading the RFC's own message first proves this decrypts like a browser does
test("a browser can read what encrypt makes", async () => {
	expect(await decrypt(decode(MESSAGE))).toBe("When I grow up, I want to be a watermelon")

	const text = JSON.stringify({ title: "🏝️ Trip", body: "Ann added Dinner, ₩30,000" })
	expect(await decrypt(await encrypt({ p256dh: P256DH, auth: AUTH }, text))).toBe(text)
})

async function decrypt(message: Uint8Array<ArrayBuffer>) {
	const curve = { name: "ECDH", namedCurve: "P-256" }
	const ours = decode(P256DH)
	const theirs = message.slice(21, 86)
	const [x, y] = [encode(ours.slice(1, 33)), encode(ours.slice(33))]
	const jwk = { kty: "EC", crv: "P-256", x, y, d: PRIVATE }

	const algorithm = {
		name: "ECDH",
		public: await crypto.subtle.importKey("raw", theirs, curve, false, []),
	}
	const shared = await crypto.subtle.deriveBits(
		algorithm,
		await crypto.subtle.importKey("jwk", jwk, curve, false, ["deriveBits"]),
		256,
	)
	const info = new Uint8Array([...bytes("WebPush: info\0"), ...ours, ...theirs])
	const secret = await hkdf(shared, decode(AUTH), info, 256)
	const salt = message.slice(0, 16)
	const key = await hkdf(secret, salt, bytes("Content-Encoding: aes128gcm\0"), 128)
	const iv = await hkdf(secret, salt, bytes("Content-Encoding: nonce\0"), 96)

	const padded = await crypto.subtle.decrypt(
		{ name: "AES-GCM", iv },
		await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["decrypt"]),
		message.slice(86),
	)
	// Without the byte that ends the padding
	return new TextDecoder().decode(padded.slice(0, -1))
}

async function hkdf(
	secret: ArrayBuffer,
	salt: Uint8Array<ArrayBuffer>,
	info: Uint8Array<ArrayBuffer>,
	bits: number,
) {
	const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"])
	return crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bits)
}

const bytes = (text: string) => new TextEncoder().encode(text)
const encode = (data: Uint8Array) =>
	btoa(String.fromCharCode(...data))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replaceAll("=", "")
const decode = (text: string) =>
	Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), c => c.charCodeAt(0))
