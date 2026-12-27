import { build } from 'esbuild'
import { mkdir, writeFile } from 'node:fs/promises'
import manifest from './package.json' with { type: 'json' }

const { outputFiles } = await build({
  entryPoints: ['src/client/index.js'],
  outfile: 'dist/client.js',
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  external: ['react', '@deepseek-ai/dsh-client-ui-primitives/client'],
  loader: { '.module.css': 'local-css' },
  write: false,
})
const script = outputFiles.find(file => file.path.endsWith('/client.js')).text
const stylesheet = outputFiles.find(file => file.path.endsWith('/client.css')).text

await mkdir('dist', { recursive: true })
await writeFile('dist/client.js', `window.__ModuleLoader__.load({
  id: ${JSON.stringify(manifest.name)},
  factory(require) {
    const module = { exports: {} };
${script}
    return module.exports;
  },
  meta: () => ({ stylesheets: { 'client.css': { text: () => ${JSON.stringify(stylesheet)} } } }),
});\n`)
