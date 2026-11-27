import * as Cloudflare from "@alchemy.run/cloudflare"
import * as GitHub from "@alchemy.run/github"
import * as Alchemy from "alchemy"
import * as Output from "alchemy/Output"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"

export default Alchemy.Stack(
  "mappd",
  {
    providers: Layer.mergeAll(Cloudflare.providers(), GitHub.providers()),
    state: Cloudflare.state()
  },
  Effect.gen(function*() {
    const stage = yield* Alchemy.Stage
    const github = yield* GitHub.GitHubEnv

    const placement = stage === "prod"
      ? { name: "mappd" }
      : stage.startsWith("pr-")
      ? {
        preview: {
          of: yield* Cloudflare.Worker.ref("website", { stage: "prod" }),
          message: `PR #${github?.pr ?? stage}`,
          ...(github === undefined ? {} : { tag: github.sha })
        }
      }
      : {}

    const website = yield* Cloudflare.Website.Vite("website", {
      ...placement,
      main: "worker/index.ts",
      compatibility: { date: "2026-11-20" },
      assets: {
        notFoundHandling: "single-page-application",
        runWorkerFirst: ["/api/*"]
      }
    })

    if (github?.pr !== undefined) {
      yield* GitHub.Comment("preview-comment", {
        owner: github.owner,
        repository: github.repository,
        issueNumber: github.pr,
        body: Output.interpolate`
          ## Preview deployed

          **URL:** ${website.url}

          Commit: ${github.sha}
        `
      })
    }

    return { url: website.url }
  })
)
