import { _electron as electron, type ElectronApplication } from 'playwright';
import { expect } from 'playwright/test';
import { execFileSync } from 'node:child_process';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import manifest from '../package.json';

const repo = join(import.meta.dir, '..');
const app = process.env.VISION_VSCODE_APP ?? '/Applications/Visual Studio Code.app';
const executable = join(app, 'Contents/MacOS/Code');

if (process.platform !== 'darwin' || !existsSync(executable)) {
  throw new Error('Screenshot generation requires VS Code for macOS. Set VISION_VSCODE_APP to the installed .app path if needed.');
}

const output = join(repo, 'assets/previews');
const themes = manifest.contributes.themes.map(({ label, path }) => ({
  label,
  destination: join(output, basename(path).replace(/-color-theme\.json$/, '.png')),
  colors: JSON.parse(readFileSync(join(repo, path), 'utf8')).colors as Record<string, string>,
}));

const root = mkdtempSync(join(tmpdir(), 'vision-screenshots-'));
const workspace = join(root, 'weather');
const userData = join(root, 'profile');
const extensions = join(root, 'extensions');

const sample = [
  'import { formatTemperature } from "./format";',
  '',
  'type Reading = {',
  '  city: string;',
  '  celsius: number;',
  '  observedAt: Date;',
  '};',
  '',
  '// Keep the warmest readings at the top.',
  'export function summarize(readings: Reading[], limit = 3) {',
  '  return [...readings]',
  '    .sort((a, b) => b.celsius - a.celsius)',
  '    .slice(0, limit)',
  '    .map(({ city, celsius }) => {',
  '      const temperature = formatTemperature(celsius);',
  '      return `${city}: ${temperature}`;',
  '    });',
  '}',
  '',
  'const forecast = summarize([',
  '  { city: "Kyoto", celsius: 24, observedAt: new Date() },',
  '  { city: "Oslo", celsius: 11, observedAt: new Date() },',
  ']);',
  '',
  'console.log(forecast.join("\\n"));',
].join('\n');
const editorFile = join(workspace, 'src/forecast.ts');

function matchesPreview(baseline: string, candidate: Buffer) {
  if (!existsSync(baseline)) return false;
  const previous = PNG.sync.read(readFileSync(baseline));
  const next = PNG.sync.read(candidate);
  if (previous.width !== next.width || previous.height !== next.height) return false;
  const differences = pixelmatch(previous.data, next.data, null, next.width, next.height, { threshold: 0.01 });
  // Allow a few stray pixels while preserving small syntax-color changes.
  return differences <= 20;
}

function createSampleWorkspace() {
  mkdirSync(join(workspace, 'src'), { recursive: true });
  writeFileSync(editorFile, sample);
  writeFileSync(join(workspace, 'src/format.ts'), [
    'export function formatTemperature(celsius: number) {',
    '  return new Intl.NumberFormat("en", { style: "unit", unit: "celsius" }).format(celsius);',
    '}',
    '',
  ].join('\n'));
  writeFileSync(join(workspace, 'package.json'), '{"name":"weather","private":true,"type":"module"}\n');
  writeFileSync(join(workspace, 'README.md'), '# Weather\n\nSummarize the latest temperature readings.\n');
}

function setTheme(label: string) {
  const settings = {
    'workbench.colorTheme': label,
    'workbench.fontAliasing': 'antialiased',
    'workbench.startupEditor': 'none',
    'workbench.secondarySideBar.defaultVisibility': 'hidden',
    'workbench.layoutControl.enabled': false,
    'chat.disableAIFeatures': true,
    'workbench.tips.enabled': false,
    'window.title': '${rootName}',
    'window.titleBarStyle': 'custom',
    'window.autoDetectColorScheme': false,
    'window.autoDetectHighContrast': false,
    'security.workspace.trust.enabled': false,
    'telemetry.telemetryLevel': 'off',
    'update.mode': 'none',
    'extensions.autoUpdate': false,
    'extensions.autoCheckUpdates': false,
    'git.enabled': false,
    'editor.minimap.enabled': false,
    'editor.scrollBeyondLastLine': false,
    'editor.cursorBlinking': 'solid',
    'editor.lightbulb.enabled': 'off',
    'editor.occurrencesHighlight': 'off',
    'editor.renderLineHighlight': 'none',
    'editor.selectionHighlight': false,
  };
  writeFileSync(join(userData, 'User/settings.json'), JSON.stringify(settings, null, 2) + '\n');
}

let editor: ElectronApplication | undefined;

try {
  createSampleWorkspace();
  mkdirSync(join(userData, 'User'), { recursive: true });
  mkdirSync(extensions);

  const vsix = join(root, 'vision.vsix');
  execFileSync('bun', ['run', 'package', '--out', vsix], { cwd: repo, stdio: 'inherit' });
  // VS Code discovers unpacked extensions here without invoking its VSIX installer.
  execFileSync('/usr/bin/unzip', ['-q', vsix, 'extension/*', '-d', root]);
  renameSync(join(root, 'extension'), join(extensions, 'vision-theme'));

  const isolatedArgs = ['--user-data-dir', userData, '--extensions-dir', extensions];
  const editorEnv = Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  // Keep the temporary window isolated from the user's VS Code session.
  delete editorEnv.VSCODE_IPC_HOOK_CLI;
  delete editorEnv.VSCODE_PORTABLE;
  delete editorEnv.ELECTRON_RUN_AS_NODE;

  setTheme(themes[0].label);
  editor = await electron.launch({
    executablePath: executable,
    args: [...isolatedArgs, '--new-window', '--skip-welcome', '--skip-release-notes', workspace, editorFile],
    env: editorEnv,
    timeout: 25_000,
  });
  const page = await editor.firstWindow({ timeout: 25_000 });
  await page.waitForURL('**/workbench*.html*', { waitUntil: 'domcontentloaded', timeout: 25_000 });
  const session = await editor.context().newCDPSession(page);
  await session.send('Emulation.setDeviceMetricsOverride', {
    width: 1130, height: 735, deviceScaleFactor: 2, mobile: false,
  });
  await page.bringToFront();
  await page.mouse.move(1040, 400);
  const captures = [];
  for (const theme of themes) {
    setTheme(theme.label);
    await page.waitForFunction(colors => {
      const workbench = document.querySelector('.monaco-workbench');
      if (!workbench) return false;
      const style = getComputedStyle(workbench);
      const code = [...document.querySelectorAll('.editor-instance .view-line')]
        .map(line => line.textContent.replace(/\u00a0/g, ' '));
      const tokens = [...document.querySelectorAll('.editor-instance .view-line span[class^=mtk]')];
      return style.getPropertyValue('--vscode-editor-background').trim() === colors['editor.background'] &&
        style.getPropertyValue('--vscode-sideBar-background').trim() === colors['sideBar.background'] &&
        style.getPropertyValue('--vscode-activityBar-background').trim() === colors['activityBar.background'] &&
        code.some(line => line.includes('export function summarize')) &&
        code.some(line => line.includes('console.log(forecast.join')) &&
        document.querySelector('.part.sidebar')?.textContent.includes('forecast.ts') &&
        document.querySelector('.command-center')?.textContent.includes('weather') &&
        !document.querySelector('.part.auxiliarybar')?.getClientRects().length &&
        ![...document.querySelectorAll('.monaco-dialog-box')].some(el => el.getClientRects().length) &&
        (document.querySelector('.part.editor')?.getBoundingClientRect().width ?? 0) > 690 &&
        new Set(tokens.map(span => getComputedStyle(span).color)).size >= 5;
    }, theme.colors, { timeout: 20_000, polling: 250 });
    let image: Buffer = Buffer.alloc(0);
    await expect.poll(async () => {
      const previous = image;
      image = await page.screenshot({ animations: 'disabled', caret: 'hide' });
      return previous.equals(image);
    }, { message: theme.label + ' to finish rendering', timeout: 20_000, intervals: [250] }).toBe(true);
    captures.push({ ...theme, image });
  }
  mkdirSync(output, { recursive: true });
  for (const { label, destination, image } of captures) {
    if (matchesPreview(destination, image)) {
      console.log(`Up to date: ${label}.`);
    } else {
      writeFileSync(destination, image);
      console.log(`Updated ${label}.`);
    }
  }
} finally {
  await editor?.close();
  rmSync(root, { recursive: true, force: true });
}
