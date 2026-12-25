// A project is app/ with the files of one template over it, and the AGENTS.md of both joined.
//   bun scripts/assemble.ts <template> <folder>    puts one together, to work on or try
//   bun scripts/assemble.ts release                makes releases/<template>.tgz of all, and releases/index.json
import { $ } from 'bun'
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')
/** What a build or a run leaves behind. */
const LEFT_OUT = ['node_modules', 'dist', 'data', '.DS_Store', 'routeTree.gen.ts']

export async function assemble(template: string, to: string): Promise<void> {
  const notes: string[] = []

  for (const from of [join(root, 'app'), ...(template === 'blank' ? [] : [join(root, 'templates', template)])]) {
    await cp(from, to, { recursive: true, filter: (path) => !LEFT_OUT.some((name) => path.endsWith(`/${name}`)) })
    notes.push((await readFile(join(from, 'AGENTS.md'), 'utf8')).trim())
  }
  await writeFile(join(to, 'AGENTS.md'), `${notes.join('\n\n')}\n`)
}

const [first, folder] = process.argv.slice(2)

if (first === 'release') {
  const out = join(root, 'releases')
  await mkdir(out, { recursive: true })
  const index = []

  for (const id of ['blank', ...(await readdir(join(root, 'templates'))).filter((name) => !name.startsWith('.')).sort()]) {
    const work = await mkdtemp(join(tmpdir(), 'starter-'))
    await assemble(id, work)
    const files = [...new Bun.Glob('**/*').scanSync({ cwd: work, dot: true })].sort()
    const tar = await new Bun.Archive(Object.fromEntries(await Promise.all(files.map(async (path) => [path, await Bun.file(join(work, path)).bytes()] as const)))).bytes()
    const body = Bun.gzipSync(tar)
    await writeFile(join(out, `${id}.tgz`), body)
    index.push({ id, file: `${id}.tgz`, sha256: new Bun.CryptoHasher('sha256').update(body).digest('hex') })
    await rm(work, { recursive: true })
  }
  await writeFile(join(out, 'index.json'), `${JSON.stringify(index, null, 2)}\n`)
  console.table(index)
} else if (first && folder) {
  await assemble(first, folder)
} else {
  console.error('Usage: bun scripts/assemble.ts <template> <folder> | release')
  process.exit(1)
}
