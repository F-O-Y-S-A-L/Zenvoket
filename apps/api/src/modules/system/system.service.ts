import fs from 'node:fs';
import path from 'node:path';
import { Injectable } from '@nestjs/common';
import JSZip from 'jszip';

@Injectable()
export class SystemService {
  async buildExportZipBuffer(): Promise<Buffer> {
    const zip = new JSZip();
    const rootDir = process.cwd();
    const allowedRootDirs = new Set(['apps', 'packages', 'infrastructure', 'scripts', 'tests', 'docs']);
    const allowedRootFiles = new Set([
      'package.json',
      'tsconfig.json',
      'tsconfig.base.json',
      'docker-compose.yml',
      '.env.example',
      '.gitignore',
      'README.md',
      'metadata.json',
    ]);
    const excludedDirs = new Set([
      'node_modules',
      '.git',
      'dist',
      '.nuxt',
      '.output',
      '.vercel',
      'coverage',
      'tmp',
    ]);
    const isBlockedFile = (name: string): boolean => {
      if (name === '.env.example' || name === '.gitignore') return false;
      if (name.startsWith('.env') || name.startsWith('.zenvoket')) return true;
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
    };

    const walk = (dir: string, relBase: string) => {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        if (excludedDirs.has(entry.name) || isBlockedFile(entry.name)) continue;
        const full = path.join(dir, entry.name);
        const rel = `${relBase}/${entry.name}`;
        if (entry.isDirectory()) {
          walk(full, rel);
        } else if (entry.isFile()) {
          zip.file(rel, fs.readFileSync(full));
        }
      }
    };

    for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory() && allowedRootDirs.has(entry.name)) {
        walk(path.join(rootDir, entry.name), `zenvoket-bundle/${entry.name}`);
      } else if (entry.isFile() && allowedRootFiles.has(entry.name) && !isBlockedFile(entry.name)) {
        zip.file(`zenvoket-bundle/${entry.name}`, fs.readFileSync(path.join(rootDir, entry.name)));
      }
    }

    return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  }
}
