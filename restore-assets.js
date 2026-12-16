import { readdir, readFile, writeFile } from 'node:fs/promises';
const directory = new URL('./public/assets/', import.meta.url);
for (const name of await readdir(directory)) {
  if (!/^[a-z]+\.(jpg|png)\.b64$/.test(name)) continue;
  const encoded = await readFile(new URL(name, directory), 'utf8');
  await writeFile(new URL(name.slice(0, -4), directory), Buffer.from(encoded.trim(), 'base64'));
}
