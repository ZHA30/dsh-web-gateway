import { build } from 'esbuild'
import { mkdir, writeFile } from 'node:fs/promises'

const { outputFiles } = await build({
  entryPoints: ['src/client/index.js'],
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  external: ['react', '@deepseek-ai/dsh-client-ui-primitives'],
  loader: { '.css': 'text' },
  write: false,
})

await mkdir('dist', { recursive: true })
await writeFile('dist/client.js', `window.__ModuleLoader__.load({
  id: 'dsh-web-gateway',
  factory(require) {
    const module = { exports: {} };
${outputFiles[0].text}
    return module.exports.default;
  },
});
`)
