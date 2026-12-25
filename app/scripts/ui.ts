// How to use a component, without reading its source: `bun run ui` lists them, `bun run ui button dialog` shows props and
// examples, `bun run ui icon calendar` finds icons.
import { join } from 'node:path'

import components from './components.json'

const [first, ...rest] = process.argv.slice(2)

if (!first) {
  for (const one of components) console.log(`${one.name}\t${one.description}`)
} else if (first === 'icon') {
  const icons = await import(Bun.resolveSync('@mingcute/react/core-regular', join(import.meta.dir, '../frontend')))
  const words = rest.join('').toLowerCase()
  const found = Object.keys(icons).filter((name) => name.toLowerCase().includes(words)).sort().slice(0, 40)
  console.log(found.length > 0 ? `import { ${found[0]} } from '@mingcute/react/core-regular'\n${found.join('\n')}` : 'No icon has this in its name.')
} else {
  for (const name of [first, ...rest]) {
    const found = components.find((one) => one.name === name)
    console.log(found ? JSON.stringify(found, null, 1).replaceAll('\\n', '\n') : `There is no "${name}". Close to it: ${components.filter((one) => one.name.includes(name) || one.description.toLowerCase().includes(name)).map((one) => one.name).join(', ') || 'nothing; run bun run ui'}`)
  }
}
