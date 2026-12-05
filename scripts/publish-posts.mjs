import { execFileSync } from "node:child_process"
import { isPublished, listPosts, loadState, markState, saveState } from "./posts-lib.mjs"

const POSTS_DIR = process.env.POSTS_DIR || "posts"
const STATE_FILE = process.env.STATE_FILE || "posts/.published.json"
const X_API_BASE = (process.env.X_API_BASE || "https://api.x.com").replace(/\/$/, "")
const dryRun = /^(1|true|yes)$/i.test(String(process.env.SOCIAL_DRY_RUN || ""))
const enabled = String(process.env.SOCIAL_PUBLISH_ENABLED || "true").toLowerCase() !== "false"
const platformFilter = (process.env.PLATFORM_FILTER || "x")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean)
const postFilter = (process.env.POST_FILTER || "").trim()
const maxAgeDays = Number(process.env.SOCIAL_MAX_POST_AGE_DAYS || 0)

function normalizePostFilter(value) {
  if (!value) return ""
  return value.endsWith(".md") ? value : `${value}.md`
}

function log(message) {
  console.log(message)
}

function cutoffDate() {
  if (!Number.isFinite(maxAgeDays) || maxAgeDays <= 0) return null
  const cutoff = new Date()
  cutoff.setUTCDate(cutoff.getUTCDate() - maxAgeDays)
  return cutoff
}

async function postTweet(accessToken, text) {
  const response = await fetch(`${X_API_BASE}/2/tweets`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ text })
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(
      `X post failed ${response.status}: ${JSON.stringify(body).slice(0, 300)}`
    )
    error.status = response.status
    throw error
  }
  return { id: body?.data?.id }
}

async function refreshXToken() {
  const clientId = process.env.X_CLIENT_ID
  const clientSecret = process.env.X_CLIENT_SECRET
  const refreshToken = process.env.X_REFRESH_TOKEN
  if (!clientId || !clientSecret || !refreshToken) return null

  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString("base64")
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken
  })
  const response = await fetch(`${X_API_BASE}/2/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    log(`X refresh failed ${response.status}: ${JSON.stringify(data).slice(0, 240)}`)
    return null
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token
  }
}

function persistRefreshedXToken(accessToken, refreshToken) {
  if (!process.env.SOCIAL_BOT_TOKEN || !process.env.GITHUB_REPOSITORY) {
    log("X token refreshed for this run but SOCIAL_BOT_TOKEN is not set; token was not persisted")
    return
  }
  const repo = process.env.GITHUB_REPOSITORY
  const env = { ...process.env, GH_TOKEN: process.env.SOCIAL_BOT_TOKEN }
  try {
    execFileSync(
      "gh",
      ["secret", "set", "X_ACCESS_TOKEN", "--env", "social-publish", "--repo", repo, "--body", "-"],
      { input: accessToken, env }
    )
    execFileSync(
      "gh",
      ["secret", "set", "X_REFRESH_TOKEN", "--env", "social-publish", "--repo", repo, "--body", "-"],
      { input: refreshToken, env }
    )
    log("Persisted refreshed X access and refresh tokens")
  } catch (error) {
    log(`Failed to persist refreshed X tokens: ${String(error).slice(0, 200)}`)
  }
}

async function publishX(post) {
  const text = post.sections.x
  if (!text) throw new Error(`${post.file}: missing X section`)

  let accessToken = process.env.X_ACCESS_TOKEN
  let response
  try {
    response = await postTweet(accessToken, text)
  } catch (error) {
    if (error.status !== 401 && error.status !== 403) throw error
    log("X access token was rejected; attempting refresh")
    const refreshed = await refreshXToken()
    if (!refreshed?.accessToken) throw error
    accessToken = refreshed.accessToken
    if (refreshed.refreshToken) persistRefreshedXToken(accessToken, refreshed.refreshToken)
    response = await postTweet(accessToken, text)
  }

  return {
    id: response.id,
    url: `https://x.com/i/status/${response.id}`
  }
}

async function main() {
  if (!enabled) {
    log("SOCIAL_PUBLISH_ENABLED is false; exiting")
    return
  }

  const state = loadState(STATE_FILE)
  const cutoff = cutoffDate()
  const wantedPost = normalizePostFilter(postFilter)
  const posts = listPosts(POSTS_DIR)
  let failures = 0

  for (const post of posts) {
    if (wantedPost && post.file !== wantedPost) continue
    if (post.data.type !== "post") continue

    const publishedAt = Date.parse(post.data.date || "")
    if (cutoff && Number.isFinite(publishedAt) && publishedAt < cutoff.getTime()) {
      log(`${post.file}: skipped by age`)
      continue
    }

    const platforms = Array.isArray(post.data.platforms) ? post.data.platforms : []
    for (const platform of platforms) {
      if (!platformFilter.includes(platform)) {
        log(`${post.file}: ${platform} not selected for this run`)
        continue
      }
      if (platform !== "x") {
        log(`${post.file}: ${platform} is manual; skipping`)
        continue
      }
      if (isPublished(state, post.file, platform)) {
        log(`${post.file}: x already published`)
        continue
      }

      if (dryRun) {
        log(`${post.file}: x dry-run ${post.sections.x?.length ?? 0} chars`)
        continue
      }

      log(`${post.file}: publishing to x`)
      try {
        const result = await publishX(post)
        markState(state, post.file, "x", {
          status: "published",
          id: result.id,
          url: result.url,
          published_at: new Date().toISOString()
        })
        saveState(STATE_FILE, state)
        log(`${post.file}: x published ${result.url}`)
      } catch (error) {
        failures += 1
        markState(state, post.file, "x", {
          status: "failed",
          error: String(error).slice(0, 300),
          failed_at: new Date().toISOString()
        })
        saveState(STATE_FILE, state)
        log(`${post.file}: x failed ${String(error).slice(0, 300)}`)
      }
    }
  }

  if (failures > 0) {
    process.exitCode = 1
  }
}

main().catch((error) => {
  console.error(String(error).slice(0, 500))
  process.exitCode = 1
})
