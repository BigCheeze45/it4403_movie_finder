/**
 * Welcome to Cloudflare Workers! This is your first worker.
 *
 * - Run `npm run dev` in your terminal to start a development server
 * - Open a browser tab at http://localhost:8787/ to see your worker in action
 * - Run `npm run deploy` to publish your worker
 *
 * Learn more at https://developers.cloudflare.com/workers/
 */

/**
 * Movie Finder is hosted on GitHub Pages, which is primarily designed and
 * intended for static content, where we cannot store secrets (e.g API keys)
 * without it being viewable in code.
 * So, for security reasons, we proxy our requests through a 
 * Cloudflare worker that has access to the TMDB API
 * keys & can securely make the request.
 * 
 */

const ALLOWED_ORIGIN = "https://bigcheeze45.github.io";
const ALLOWED_TMDB_HOST = "api.themoviedb.org";
const ALLOWED_TMDB_PATH_PREFIX = "/3/";

function jsonError(message, status, corsHeaders) {
	return new Response(JSON.stringify({ error: message }), {
		status,
		headers: { ...corsHeaders, "Content-Type": "application/json" },
	});
}

function validateTmdbUrl(rawUrl) {
	if (!rawUrl || typeof rawUrl !== "string") {
		return null;
	}

	let parsed;
	try {
		parsed = new URL(rawUrl.trim());
	} catch {
		return null;
	}

	if (parsed.protocol !== "https:") return null;
	if (parsed.hostname !== ALLOWED_TMDB_HOST) return null;
	if (parsed.port !== "") return null;
	if (parsed.username || parsed.password) return null;
	if (!parsed.pathname.startsWith(ALLOWED_TMDB_PATH_PREFIX)) return null;

	return parsed.toString();
}

export default {
	async fetch(request, env, ctx) {
		const origin = request.headers.get("Origin");

		const corsHeaders = {
			"Access-Control-Allow-Origin": ALLOWED_ORIGIN,
			"Access-Control-Allow-Headers": "Content-Type",
			"Access-Control-Allow-Methods": "GET, OPTIONS",
		};

		// Handle browser CORS preflight requests
		if (request.method === "OPTIONS") {
			return new Response(null, { headers: corsHeaders });
		}

		// Reject requests from unauthorized browser origins
		if (origin !== ALLOWED_ORIGIN) {
			return new Response("Forbidden: Invalid Origin", { status: 403 });
		}

		if (request.method !== "GET") {
			return jsonError("Method not allowed", 405, corsHeaders);
		}

		// Ensure requests only target TMDB API endpoints
		const incomingUrl = new URL(request.url);
		const targetUrl = validateTmdbUrl(incomingUrl.searchParams.get("url"));
		if (!targetUrl) {
			return jsonError("Forbidden: Only TMDB API v3 endpoints are supported", 403, corsHeaders);
		}

		try {
			// Make TMDB API request and return the response
			const apiRequest = new Request(targetUrl, {
				method: "GET",
				headers: {
					"Accept": "application/json",
					"Authorization": `Bearer ${env.TMDB_ACCESS_TOKEN}`,
				},
				redirect: "manual",
			});

			const apiResponse = await fetch(apiRequest);
			const responseHeaders = new Headers(apiResponse.headers);
			Object.entries(corsHeaders).forEach(([key, value]) => {
				responseHeaders.set(key, value);
			});

			return new Response(apiResponse.body, {
				status: apiResponse.status,
				headers: responseHeaders,
			});
		} catch (error) {
			return jsonError("Proxy request failed", 500, corsHeaders);
		}
	},
};
