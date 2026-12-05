import { listPosts, validatePost } from "./posts-lib.mjs"

const posts = listPosts("posts")
const errors = posts.flatMap(validatePost)

for (const post of posts) {
  const platforms = Array.isArray(post.data.platforms)
    ? post.data.platforms.join(",")
    : "none"
  const sections = Object.keys(post.sections).join(",") || "none"
  console.log(`${post.file} platforms=${platforms} sections=${sections}`)
}

if (errors.length > 0) {
  console.error("Post validation failed:")
  for (const error of errors) console.error(`- ${error}`)
  process.exit(1)
}

console.log(`Validated ${posts.length} posts`)
