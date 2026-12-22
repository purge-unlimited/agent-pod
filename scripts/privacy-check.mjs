// Only print paths and rule names. Never include matched text in CI logs.
import { execFileSync } from 'node:child_process'
import { readFileSync, lstatSync } from 'node:fs'
import { createHash } from 'node:crypto'

// Only these exact synthetic test lines are exempt.
const fixtures = new Set([
  'packages/domain/test/browser.test.ts:e425a43c9fe9a0897052d911102020b44654544c81fa966852e2ce9008da661f',
  'packages/domain/test/policy.test.ts:44dc8bd2f881d510230c2b37c4d15a93e4111838af81969cdeaa2ca5f8c8e230',
  'packages/domain/test/secrets.test.ts:efb1c665804d943d1478fe65cf900a92849157dd1e781859540a8c4e10dc1d3e',
])
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean)
const rules = [
  ['personal home', /(?:[a-zA-Z]:[\\/]+Users[\\/]+|\/(?:Users|home)\/)(?!example\b|runner\b|user\b)[\w.-]+/],
  ['private material', /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/],
  ['access key', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[\w]{40,}|sk-[\w-]{24,}|AKIA[A-Z0-9]{16})\b/],
  ['URL credentials', /\bhttps?:\/\/[^\s/@:]+:[^\s/@]+@/i],
]
function report(file, rule) {
  console.error(JSON.stringify({ file, rule }))
  process.exitCode = 1
}
for (const file of files) {
  if (/(?:^|\/)\.env(?:$|\.(?!example$))|\.(?:db|sqlite3?|log|pem|key|pfx|jsonl)$/i.test(file)) report(file, 'local file')
  if (!lstatSync(file).isFile()) continue
  const bytes = readFileSync(file)
  if (bytes.includes(0)) continue
  const source = bytes.toString()
  for (const [name, pattern] of rules) {
    if (!pattern.test(source)) continue
    for (const line of source.split(/\r?\n/)) {
      if (!pattern.test(line)) continue
      const digest = createHash('sha256').update(line.trim()).digest('hex')
      if (!fixtures.has(file + ':' + digest)) report(file, name)
    }
  }
}
console.log('Repository files checked:', files.length)
