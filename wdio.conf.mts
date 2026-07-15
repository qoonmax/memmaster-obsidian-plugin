import * as path from 'node:path';
import { env } from 'node:process';
import type { Capabilities, Options } from '@wdio/types';
import { parseObsidianVersions } from 'wdio-obsidian-service';

const cacheDir = path.resolve('.obsidian-cache');
const versions = await parseObsidianVersions(
	env.OBSIDIAN_VERSIONS ?? 'latest/latest',
	{ cacheDir },
);

export const config: Options.Testrunner & Capabilities.WithRequestedTestrunnerCapabilities = {
	runner: 'local',
	framework: 'mocha',
	specs: ['./test/e2e/**/*.e2e.ts'],
	maxInstances: Number(env.WDIO_MAX_INSTANCES ?? 1),
	capabilities: versions.map(([appVersion, installerVersion]) => ({
		browserName: 'obsidian',
		'wdio:obsidianOptions': {
			appVersion,
			installerVersion,
			plugins: ['.e2e-plugin'],
			vault: 'test/e2e/vault',
		},
	})),
	services: ['obsidian'],
	reporters: ['obsidian'],
	cacheDir,
	mochaOpts: {
		ui: 'bdd',
		timeout: 60_000,
	},
	waitforInterval: 250,
	waitforTimeout: 10_000,
	logLevel: 'warn',
	injectGlobals: false,
};
