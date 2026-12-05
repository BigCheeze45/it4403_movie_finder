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

const ALLOWED_ORIGIN = "https://bigcheeze45.github.io"

export default {
	async fetch(request, env, ctx) {
		const origin = request.headers.get("Origin")

		const corsHeaders = {
			"Access-Control-Allow-Origin": ALLOWED_ORIGIN,
			"Access-Control-Allow-Headers": "Content-Type",
			"Access-Control-Allow-Methods": "GET, POST, OPTIONS",
		}

		// Handle browser CORS preflight requests
		if (request.method === "OPTIONS") {
			return new Response(null, { headers: corsHeaders })
		}

		// Reject requests from unauthorized browser origins
		if (origin !== ALLOWED_ORIGIN) {
			return new Response("Forbidden: Invalid Origin", { status: 403 })
		}

		// TODO: make sure request is only to TMDB
		const incomingUrl = new URL(request.url)
		const targetUrl = incomingUrl.searchParams.get("url")
		// console.log(targetUrl)

		try {
			// Make TMDB API request and return the response
			const apiRequest = new Request(targetUrl, {
				method: 'GET',
				headers: {
					"Content-Type": "application/json",
					"Authorization": `Bearer ${env.TMDB_ACCESS_TOKEN}`,
				},
				body: request.method !== "GET" && request.method !== "HEAD" ? request.body : null,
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
			return new Response(JSON.stringify({ error: "Proxy request failed" }), {
				status: 500,
				headers: { ...corsHeaders, "Content-Type": "application/json" },
			});
		}
	}
};
