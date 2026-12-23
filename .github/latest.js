// Writes the list the app reads to find updates. Usage: node latest.js v1.2.3 <folder of installers and .sig files>
const fs = require('fs'), [, , tag, dir] = process.argv, platforms = {}
const kinds = [[/\.app\.tar\.gz$/, 'darwin-aarch64'], [/-setup\.exe$/, 'windows-x86_64'], [/\.AppImage$/, 'linux-x86_64']]
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.sig'))) {
  const name = f.slice(0, -4), key = kinds.find(k => k[0].test(name))?.[1]
  if (key) platforms[key] = { signature: fs.readFileSync(`${dir}/${f}`, 'utf8').trim(), url: `https://github.com/${process.env.GH_REPO}/releases/download/${tag}/${name}` }
}
if (Object.keys(platforms).length !== kinds.length) throw Error('missing update files, got: ' + Object.keys(platforms))
console.log(JSON.stringify({ version: tag.slice(1), platforms }, null, 2))
