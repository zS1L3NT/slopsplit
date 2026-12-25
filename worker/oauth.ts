import { Hono } from "hono"
import { cors } from "hono/cors"
import { HTTPException } from "hono/http-exception"
import { z } from "zod"
import { newAccessKey } from "./passwords"

const CODE_LIFETIME = 10 * 60 * 1000

const authorizeInput = z.object({
	response_type: z.literal("code", "Only the code flow is supported"),
	redirect_uri: z.url(),
	code_challenge: z.string().min(43).max(128),
	code_challenge_method: z.literal("S256", "Use PKCE with S256"),
	state: z.string().optional(),
})

const tokenInput = z.object({
	grant_type: z.literal("authorization_code"),
	code: z.string(),
	code_verifier: z.string(),
	redirect_uri: z.string(),
})

/**
 * Just enough OAuth for MCP clients like Claude. Connecting grants no ledgers by itself, so
 * there is no sign-in or consent page: ledgers are added later through add_ledger.
 */
export const oauth = new Hono<{ Bindings: Env }>()

// Clients that run in a browser read the metadata and swap codes from another origin
oauth.use("/.well-known/*", cors())
oauth.use("/api/oauth/*", cors())

oauth.on(
	"GET",
	["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/*"],
	c => {
		const { origin } = new URL(c.req.url)
		return c.json({
			resource: `${origin}/api/mcp`,
			authorization_servers: [origin],
			bearer_methods_supported: ["header"],
		})
	},
)

oauth.get("/.well-known/oauth-authorization-server", c => {
	const { origin } = new URL(c.req.url)
	return c.json({
		issuer: origin,
		authorization_endpoint: `${origin}/api/oauth/authorize`,
		token_endpoint: `${origin}/api/oauth/token`,
		registration_endpoint: `${origin}/api/oauth/register`,
		response_types_supported: ["code"],
		grant_types_supported: ["authorization_code"],
		code_challenge_methods_supported: ["S256"],
		token_endpoint_auth_methods_supported: ["none"],
		client_id_metadata_document_supported: true,
	})
})

/** Any client may register, and nothing is kept, so it gets a fresh id back. */
oauth.post("/api/oauth/register", async c => {
	const client = await c.req.json<Record<string, unknown>>()
	return c.json(
		{
			...client,
			client_id: crypto.randomUUID(),
			client_id_issued_at: Math.floor(Date.now() / 1000),
			token_endpoint_auth_method: "none",
			grant_types: ["authorization_code"],
			response_types: ["code"],
		},
		201,
	)
})

oauth.get("/api/oauth/authorize", async c => {
	const input = authorizeInput.parse(c.req.query())
	const redirect = new URL(input.redirect_uri)
	const local = ["localhost", "127.0.0.1", "[::1]"].includes(redirect.hostname)
	if (redirect.protocol !== "https:" && !(local && redirect.protocol === "http:")) {
		throw new HTTPException(400, { message: "The redirect address must use https" })
	}

	const code = newAccessKey()
	await c.env.DB.batch([
		c.env.DB.prepare("DELETE FROM oauth_codes WHERE expires_at < ?").bind(Date.now()),
		c.env.DB.prepare(
			"INSERT INTO oauth_codes (id, code_challenge, redirect_uri, expires_at) VALUES (?, ?, ?, ?)",
		).bind(code, input.code_challenge, input.redirect_uri, Date.now() + CODE_LIFETIME),
	])

	redirect.searchParams.set("code", code)
	if (input.state) redirect.searchParams.set("state", input.state)
	redirect.searchParams.set("iss", new URL(c.req.url).origin)
	return c.redirect(redirect.toString())
})

oauth.post("/api/oauth/token", async c => {
	const { data: input } = tokenInput.safeParse(await c.req.parseBody())
	if (!input) return c.json({ error: "unsupported_grant_type" }, 400)

	// Deleting as it reads makes each code work once
	const code = await c.env.DB.prepare(
		"DELETE FROM oauth_codes WHERE id = ? RETURNING code_challenge, redirect_uri, expires_at",
	)
		.bind(input.code)
		.first<{ code_challenge: string; redirect_uri: string; expires_at: number }>()
	const challenge = new Uint8Array(
		await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input.code_verifier)),
	).toBase64({ alphabet: "base64url", omitPadding: true })
	if (
		!code ||
		code.expires_at < Date.now() ||
		code.redirect_uri !== input.redirect_uri ||
		code.code_challenge !== challenge
	) {
		return c.json({ error: "invalid_grant" }, 400)
	}

	// Never stored: the MCP route only keeps its hash, as the keyring's id
	return c.json({ access_token: newAccessKey(), token_type: "Bearer" })
})
