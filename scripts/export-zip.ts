import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';

const ALLOWED_ROOT_DIRS = new Set(['apps', 'packages', 'infrastructure', 'scripts', 'tests', 'docs']);
const ALLOWED_ROOT_FILES = new Set([
  'package.json',
  'tsconfig.json',
  'tsconfig.base.json',
  'docker-compose.yml',
  '.env.example',
  '.gitignore',
  'README.md',
  'metadata.json',
]);

const EXCLUDED_DIRS = new Set(['node_modules', '.git', 'dist', '.nuxt', '.output', 'coverage', 'tmp']);

function isSensitiveOrExcludedFile(name: string): boolean {
  if (name === '.env.example' || name === '.gitignore') return false;
  if (name.startsWith('.env')) return true;
  if (name.startsWith('.hookrelay')) return true;
  return (
    name.endsWith('.zip') ||
    name.endsWith('.tar.gz') ||
    name.endsWith('.tgz') ||
    name.endsWith('.log') ||
    name.endsWith('.pem') ||
    name.endsWith('.key') ||
    name.endsWith('.p12') ||
    name.endsWith('.pfx') ||
    name.endsWith('.crt') ||
    name.endsWith('.db') ||
    name.endsWith('.sqlite')
  );
}

async function main() {
  const zip = new JSZip();
  const rootDir = process.cwd();

  const walk = (dir: string, relBase: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      if (EXCLUDED_DIRS.has(entry.name) || isSensitiveOrExcludedFile(entry.name)) continue;
      const full = path.join(dir, entry.name);
      const rel = `${relBase}/${entry.name}`;
      if (entry.isDirectory()) walk(full, rel);
      else if (entry.isFile()) zip.file(rel, fs.readFileSync(full));
    }
  };

  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory() && ALLOWED_ROOT_DIRS.has(entry.name)) {
      walk(path.join(rootDir, entry.name), `hookrelay-bundle/${entry.name}`);
    } else if (entry.isFile() && ALLOWED_ROOT_FILES.has(entry.name) && !isSensitiveOrExcludedFile(entry.name)) {
      zip.file(`hookrelay-bundle/${entry.name}`, fs.readFileSync(path.join(rootDir, entry.name)));
    }
  }

  const outPath = path.resolve(rootDir, 'hookrelay-platform.zip');
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  fs.writeFileSync(outPath, buf);
  console.log(`Created ${outPath} (${buf.length} bytes)`);
}

void main();
