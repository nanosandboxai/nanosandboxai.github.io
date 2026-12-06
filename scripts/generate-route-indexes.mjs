import { copyFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { readFileSync, existsSync } from 'node:fs'

const root = process.cwd()
const dist = path.join(root, 'dist')
const indexFile = path.join(dist, 'index.html')
const dataDir = path.join(root, '.generated', 'data')

function readJson(name, fallback) {
  const file = path.join(dataDir, name)
  if (!existsSync(file)) return fallback
  return JSON.parse(readFileSync(file, 'utf8'))
}

const routes = new Set(['articles', 'coming-soon', 'docs', 'agents', 'skill', 'mcp'])

for (const article of readJson('articles.json', [])) {
  if (article.slug) routes.add(`articles/${article.slug}`)
}

for (const post of readJson('coming-soon.json', [])) {
  if (post.slug) routes.add(`coming-soon/${post.slug}`)
}

for (const section of readJson('docs-manifest.json', [])) {
  if (!section.slug) continue
  routes.add(`docs/${section.slug}`)
  for (const page of section.pages ?? []) {
    if (page.path) routes.add(`docs/${page.path}`)
  }
}

for (const route of routes) {
  const target = path.join(dist, route, 'index.html')
  await mkdir(path.dirname(target), { recursive: true })
  await copyFile(indexFile, target)
}

console.log(`[route-indexes] wrote ${routes.size} SPA route entry points`)
