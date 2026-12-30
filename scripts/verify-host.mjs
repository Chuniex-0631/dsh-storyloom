// Run from the repository root after installing @deepseek-ai/dsh into .local/host.
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawn, execFileSync } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { once } from 'node:events'
import assert from 'node:assert/strict'

const root = resolve(process.env.DSH_TEST_DIR ?? '.local/host', 'node_modules/@deepseek-ai')
const bin = join(root, 'dsh/lib/bin.js')
const llm = pathToFileURL(join(root, 'dsh-llm/lib/index.js')).href
const home = mkdtempSync(join(tmpdir(), 'storyloom-host-'))
const env = { ...process.env, DSH_HOME: home }
const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
const pack = resolve(process.argv[2] ?? 'dsh-storyloom-' + version + '.tgz')
let child
try {
  assert.ok(existsSync(bin), 'Install the DSH test host first (docs/DEVELOPMENT.md)')
  assert.ok(existsSync(pack), 'Run npm pack first')
  execFileSync(process.execPath, [bin, 'plugin', '--profile', 'web', 'add', pack], {
    cwd: home, env, timeout: 120000, stdio: 'inherit'
  })
  const folder = join(home, 'profiles/web/node_modules/storyloom-probe')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'package.json'), JSON.stringify({ type: 'module', name: 'storyloom-probe', version: '1.0.0', main: './index.js' }))
  writeFileSync(join(folder, 'index.js'), readFileSync('scripts/probe.js', 'utf8').replace('@deepseek-ai/dsh-llm', llm))
  const patch = join(home, 'probe.yml')
  writeFileSync(patch, '- insert:\n    - id: loom-probe\n      name: storyloom-probe\n')
  const result = join(home, 'probe-result.json')
  child = spawn(process.execPath, [bin, 'web', '--patch', patch, '--no-open', '--port', '0'], {
    env, cwd: home, stdio: ['ignore', 'pipe', 'pipe']
  })
  let log = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { log = (log + data).slice(-6000) })
  for (let i = 0; i < 400 && child.exitCode === null && !existsSync(result); i++) await wait(100)
  assert.ok(existsSync(result), 'DSH probe failed\n' + log.replace(/token=[^\s]+/g, 'token=***'))
  const status = JSON.parse(readFileSync(result, 'utf8'))
  assert.ok(status.ok, status.error + '\n' + log.replace(/token=[^\s]+/g, 'token=***'))
  console.log('Storyloom • packaged host test passed with ' + status.calls + ' offline turns.')
} finally {
  if (child && child.exitCode === null && !child.signalCode) {
    const exited = once(child, 'exit')
    child.kill()
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000)
    await exited
    clearTimeout(timer)
  }
  rmSync(home, { recursive: true, force: true, maxRetries: 3 })
}
