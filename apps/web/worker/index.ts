const visitPath = "/api/visit"

const botAgent = /bot|crawl|spider|slurp|headless|lighthouse|curl|wget|python|httpie|postman|axios|node-fetch|undici|go-http|java|okhttp/i

const reply = (status: number, headers: HeadersInit = {}) => new Response(null, { status, headers })

const isBrowserCall = (request: Request, url: URL) =>
  request.headers.get("origin") === url.origin &&
  request.headers.get("sec-fetch-site") === "same-origin" &&
  request.headers.get("sec-fetch-mode") === "cors" &&
  !botAgent.test(request.headers.get("user-agent") ?? "")

export default {
  fetch: async (request) => {
    const url = new URL(request.url)
    if (url.pathname !== visitPath) return reply(404)
    if (request.method !== "POST") return reply(405, { allow: "POST" })
    if (!isBrowserCall(request, url)) return reply(403)

    console.log("User accessed the app")
    return reply(204)
  }
} satisfies ExportedHandler
