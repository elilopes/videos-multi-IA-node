import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const root = process.cwd();
const violations = [];
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (/\.(tsx?|jsx?)$/.test(entry.name)) {
      const content = readFileSync(path, 'utf8');
      if (/from\s*['"]@tauri-apps\//.test(content) || /require\(['"]@tauri-apps\//.test(content)) violations.push(path);
    }
  }
}
walk(join(root, 'src'));
if (existsSync(join(root, 'src-tauri'))) violations.push('src-tauri (diretório nativo não permitido no repositório web)');
if (violations.length) { process.stderr.write('Violação de fronteira Web/Desktop:\n' + violations.join('\n') + '\n'); process.exit(1); }
process.stdout.write('Fronteira Web/Desktop validada: nenhuma dependência Tauri no frontend.\n');
