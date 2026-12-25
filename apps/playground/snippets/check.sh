# Both releases have already been saved in this file.
cat > releases.json <<'JSON'
{
  "candidate": { "djs": "discord.js@14.28.1" },
  "baseline": { "djs": "discord.js@14.27.0" }
}
JSON

echo '<ApiLink to="djs:Client.login" />' > auth.mdx
pnpm exec grain-check grain.sqlite releases.json auth.mdx
