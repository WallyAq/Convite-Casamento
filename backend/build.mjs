import { mkdir, copyFile, cp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'public');
// Limpa somente a saída do build para não republicar arquivos removidos.
if (path.relative(root, path.resolve(output)) !== 'public') throw new Error('Destino de build inválido.');
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
for (const file of ['index.html','script.js','style.css','guest.js','admin.html','admin.js']) {
  await copyFile(path.join(root, file), path.join(output, file));
}
// Apenas mídia e fontes utilizadas pelo convite.
await cp(path.join(root, 'assets'), path.join(output, 'assets'), {
  recursive: true, filter: source => !path.extname(source) || /\.(jpg|jpeg|png|webp|svg|woff|woff2|mp3)$/i.test(source),
});
console.log('Arquivos públicos preparados para a Vercel.');
