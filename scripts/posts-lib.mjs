import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"

export const LIMITS = {
  linkedin: 3000,
  x: 280,
  bsky: 300,
  mastodon: 500
}

const KNOWN_PLATFORMS = new Set(Object.keys(LIMITS))
const PUBLISHED_STATUSES = new Set(["published", "already-posted", "skipped"])

export function parseFrontmatter(raw) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  if (!match) return { data: {}, body: raw }

  const data = {}
  for (const line of match[1].split(/\r?\n/)) {
    const index = line.indexOf(":")
    if (index === -1) continue
    const key = line.slice(0, index).trim()
    let value = line.slice(index + 1).trim()
    if (value.startsWith("[") && value.endsWith("]")) {
      value = value
        .slice(1, -1)
        .split(",")
        .map((item) => item.trim().replace(/^["']|["']$/g, ""))
        .filter(Boolean)
    } else {
      value = value.replace(/^["']|["']$/g, "")
    }
    data[key] = value
  }

  return { data, body: raw.slice(match[0].length) }
}

export function parseSections(body) {
  const sections = {}
  const pattern =
    /<!--\s*(linkedin|x|bsky|mastodon)\s*-->([\s\S]*?)(?=<!--\s*(?:linkedin|x|bsky|mastodon)\s*-->|$)/gi
  let match
  while ((match = pattern.exec(body)) !== null) {
    sections[match[1].toLowerCase()] = match[2].trim()
  }
  return sections
}

export function readPost(dir, file) {
  const raw = readFileSync(join(dir, file), "utf8")
  const { data, body } = parseFrontmatter(raw)
  return {
    file,
    data,
    body,
    sections: parseSections(body)
  }
}

export function listPosts(dir) {
  return readdirSync(dir)
    .filter((file) => file.endsWith(".md"))
    .sort()
    .map((file) => readPost(dir, file))
}

export function validatePost(post) {
  const errors = []
  const platforms = Array.isArray(post.data.platforms) ? post.data.platforms : []

  if (post.data.type !== "post") {
    errors.push(`${post.file}: type must be "post"`)
  }
  if (!post.data.title) {
    errors.push(`${post.file}: missing title`)
  }
  if (post.data.date && Number.isNaN(Date.parse(post.data.date))) {
    errors.push(`${post.file}: invalid date "${post.data.date}"`)
  }
  if (platforms.length === 0) {
    errors.push(`${post.file}: missing platforms`)
  }

  for (const platform of platforms) {
    if (!KNOWN_PLATFORMS.has(platform)) {
      errors.push(`${post.file}: unsupported platform "${platform}"`)
      continue
    }
    const text = post.sections[platform]
    if (!text) {
      errors.push(`${post.file}: missing <!-- ${platform} --> section`)
      continue
    }
    if (text.length > LIMITS[platform]) {
      errors.push(
        `${post.file}: ${platform} is ${text.length} characters, limit is ${LIMITS[platform]}`
      )
    }
  }

  return errors
}

export function loadState(file) {
  if (!existsSync(file)) return { version: 1, posts: {} }
  const parsed = JSON.parse(readFileSync(file, "utf8"))
  return {
    version: parsed.version ?? 1,
    posts: parsed.posts ?? {}
  }
}

export function saveState(file, state) {
  writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`)
}

export function isPublished(state, file, platform) {
  const status = state.posts?.[file]?.[platform]?.status
  return PUBLISHED_STATUSES.has(status)
}

export function markState(state, file, platform, value) {
  if (!state.posts[file]) state.posts[file] = {}
  state.posts[file][platform] = value
}
