import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

globalThis.window ??= globalThis;

const compiled = await build({
	stdin: {
		contents: "export { resetAllReviewProgress } from './src/core/scheduler';",
		resolveDir: process.cwd(),
		sourcefile: 'reset-progress-entry.ts',
		loader: 'ts',
	},
	bundle: true,
	format: 'esm',
	platform: 'node',
	target: 'node18',
	write: false,
	plugins: [{
		name: 'obsidian-stub',
		setup(pluginBuild) {
			pluginBuild.onResolve({ filter: /^obsidian$/ }, () => ({
				path: 'obsidian',
				namespace: 'obsidian-stub',
			}));
			pluginBuild.onLoad({ filter: /.*/, namespace: 'obsidian-stub' }, () => ({
				contents: [
					"export class Plugin {}",
					"export class TFolder {}",
					"export class TFile {}",
					"export class Notice { constructor() {} }",
					"export function setIcon() {}",
					"export function normalizePath(path) { return path.replace(/\\\\/g, '/').replace(/\\/{2,}/g, '/'); }",
					"export function requestUrl() { throw new Error('unexpected'); }",
				].join('\n'),
				loader: 'js',
			}));
		},
	}],
});

const moduleUrl = `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`;
const { resetAllReviewProgress } = await import(moduleUrl);

function createPlugin(files) {
	const store = new Map(files.map(([path, content]) => [path, { file: { path }, content }]));
	const triggered = [];

	return {
		triggered,
		store,
		i18n: { t: (key) => key },
		events: { trigger: (name) => triggered.push(name) },
		app: {
			vault: {
				getMarkdownFiles: () => [...store.values()].map((entry) => entry.file),
				cachedRead: async (file) => store.get(file.path).content,
				modify: async (file, content) => { store.get(file.path).content = content; },
			},
		},
	};
}

test('resets card scheduling metadata and keeps unrelated frontmatter', async () => {
	const plugin = createPlugin([['card.md', [
		'---',
		'title: My note',
		'tags:',
		'  - flashcard',
		'  - biology',
		'memmaster-next-review: 2027-01-01T00:00:00.000Z',
		'memmaster-fsrs-state: Review',
		'memmaster-fsrs-stability: 12.5',
		'memmaster-fsrs-difficulty: 5.1',
		'memmaster-fsrs-scheduled-days: 30',
		'memmaster-fsrs-reps: 4',
		'memmaster-fsrs-lapses: 1',
		'memmaster-fsrs-learning-steps: 0',
		'memmaster-fsrs-last-review: 2026-12-02T00:00:00.000Z',
		'---',
		'',
		'# Body stays intact',
		'',
	].join('\n')]]);

	const count = await resetAllReviewProgress(plugin);
	const content = plugin.store.get('card.md').content;

	assert.equal(count, 1);
	assert.equal(content, [
		'---',
		'title: My note',
		'tags:',
		'  - flashcard',
		'  - biology',
		'---',
		'',
		'# Body stays intact',
		'',
	].join('\n'));
	assert.ok(!content.includes('memmaster-'));
	assert.deepEqual(plugin.triggered, ['memmaster:card-updated', 'memmaster:test-updated']);
});

test('resets test files while preserving test identity keys', async () => {
	const plugin = createPlugin([['memmaster_tests/t1.md', [
		'---',
		'memmaster-type: test',
		'memmaster-next-review: 2027-05-05T00:00:00.000Z',
		'memmaster-fsrs-state: Review',
		'memmaster-fsrs-stability: 3',
		'memmaster-fsrs-difficulty: 7',
		'memmaster-fsrs-scheduled-days: 9',
		'memmaster-fsrs-reps: 2',
		'memmaster-fsrs-lapses: 0',
		'memmaster-fsrs-learning-steps: 0',
		'memmaster-source-card: "Cards/one.md"',
		'memmaster-provider: openai',
		'---',
		'# Question?',
		'',
		'```memmaster-test',
		'{}',
		'```',
	].join('\n')]]);

	await resetAllReviewProgress(plugin);
	const content = plugin.store.get('memmaster_tests/t1.md').content;

	assert.equal(content, [
		'---',
		'memmaster-type: test',
		'memmaster-source-card: "Cards/one.md"',
		'memmaster-provider: openai',
		'---',
		'# Question?',
		'',
		'```memmaster-test',
		'{}',
		'```',
	].join('\n'));
	assert.ok(!content.includes('memmaster-fsrs'));
	assert.ok(!content.includes('memmaster-next-review'));
});

test('clears legacy scheduling keys and drops an emptied frontmatter block', async () => {
	const plugin = createPlugin([['legacy.md', [
		'---',
		'memmaster-stage: 11',
		'memmaster-completed: true',
		'memmaster-completed-at: 2025-01-01',
		'---',
		'body',
	].join('\n')]]);

	await resetAllReviewProgress(plugin);
	const content = plugin.store.get('legacy.md').content;

	assert.equal(content, 'body');
});

test('skips files without memmaster scheduling metadata', async () => {
	const plugin = createPlugin([
		['plain.md', '---\ntitle: Plain\n---\nbody'],
		['no-frontmatter.md', '# Just a note'],
	]);

	const count = await resetAllReviewProgress(plugin);

	assert.equal(count, 0);
	assert.equal(plugin.store.get('plain.md').content, '---\ntitle: Plain\n---\nbody');
	assert.equal(plugin.store.get('no-frontmatter.md').content, '# Just a note');
	assert.deepEqual(plugin.triggered, []);
});
