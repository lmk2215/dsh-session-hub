#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_SRC_DIR = path.resolve(SCRIPT_DIR, '..');
const PLUGIN_ID = 'dsh-session-hub';
const PROFILES = ['desktop', 'acp'];

function parseFlags(argv) {
  const flags = {
    uninstall: false,
    dshHome: process.env.DSH_HOME ? path.resolve(process.env.DSH_HOME) : path.join(os.homedir(), '.dsh'),
  };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--uninstall') flags.uninstall = true;
    else if (argv[i] === '--dsh-home' && argv[i + 1]) {
      flags.dshHome = path.resolve(argv[i + 1]);
      i += 1;
    }
  }
  return flags;
}

function atomicWriteText(targetPath, content) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  try {
    fs.renameSync(tmpPath, targetPath);
  } catch {
    fs.copyFileSync(tmpPath, targetPath);
    fs.rmSync(tmpPath, { force: true });
  }
}

function copyPluginFiles(srcDir, destDir) {
  if (path.resolve(srcDir).toLowerCase() === path.resolve(destDir).toLowerCase()) return;
  fs.mkdirSync(destDir, { recursive: true });
  const skip = new Set(['.git', 'node_modules', 'test']);
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (skip.has(entry.name) || entry.name.endsWith('.tmp')) continue;
    const s = path.join(srcDir, entry.name);
    const d = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyPluginFiles(s, d);
    } else if (entry.isFile()) {
      fs.copyFileSync(s, d);
    }
  }
}

function ensureJunctionOrSymlink(linkPath, targetDir) {
  fs.mkdirSync(path.dirname(linkPath), { recursive: true });
  try {
    const st = fs.lstatSync(linkPath);
    if (st.isSymbolicLink() || st.isDirectory()) {
      fs.rmSync(linkPath, { recursive: true, force: true });
    } else {
      fs.unlinkSync(linkPath);
    }
  } catch {
    // not present
  }
  fs.symlinkSync(targetDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
}

function patchProfile(profileDir, pluginDestDir, uninstall) {
  const pkgPath = path.join(profileDir, 'package.json');
  if (!fs.existsSync(pkgPath)) {
    return { profileDir, skipped: true };
  }

  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  pkg.dsh = pkg.dsh && typeof pkg.dsh === 'object' ? pkg.dsh : {};
  pkg.dsh.profile = pkg.dsh.profile && typeof pkg.dsh.profile === 'object' ? pkg.dsh.profile : {};
  const bundles = Array.isArray(pkg.dsh.profile.bundles) ? [...pkg.dsh.profile.bundles] : [];
  const deps = pkg.dependencies && typeof pkg.dependencies === 'object' ? { ...pkg.dependencies } : {};
  const linkPath = path.join(profileDir, 'node_modules', PLUGIN_ID);

  if (uninstall) {
    pkg.dsh.profile.bundles = bundles.filter((b) => b !== PLUGIN_ID);
    delete deps[PLUGIN_ID];
    pkg.dependencies = deps;
    atomicWriteText(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
    try {
      fs.rmSync(linkPath, { recursive: true, force: true });
    } catch {
      // ignore
    }
    return { profileDir, action: 'uninstalled' };
  }

  // Backup once before first modification if not backed up
  const bakPath = `${pkgPath}.bak-session-hub`;
  if (!fs.existsSync(bakPath)) {
    fs.copyFileSync(pkgPath, bakPath);
  }

  if (!bundles.includes(PLUGIN_ID)) {
    bundles.push(PLUGIN_ID);
  }
  pkg.dsh.profile.bundles = bundles;
  deps[PLUGIN_ID] = `file:../../plugins/${PLUGIN_ID}`;
  pkg.dependencies = deps;

  atomicWriteText(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
  ensureJunctionOrSymlink(linkPath, pluginDestDir);
  return { profileDir, action: 'installed' };
}

function main() {
  const flags = parseFlags(process.argv.slice(2));
  const pluginDestDir = path.join(flags.dshHome, 'plugins', PLUGIN_ID);

  if (!flags.uninstall) {
    copyPluginFiles(PLUGIN_SRC_DIR, pluginDestDir);
  }

  const profileResults = PROFILES.map((name) =>
    patchProfile(path.join(flags.dshHome, 'profiles', name), pluginDestDir, flags.uninstall),
  );

  if (flags.uninstall) {
    try {
      fs.rmSync(pluginDestDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }

  console.log(
    JSON.stringify(
      {
        status: flags.uninstall ? 'UNINSTALLED' : 'INSTALLED',
        pluginId: PLUGIN_ID,
        dshHome: flags.dshHome,
        pluginDestDir,
        profiles: profileResults,
      },
      null,
      2,
    ),
  );
}

main();
