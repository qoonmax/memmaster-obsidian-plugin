import type MemMasterPlugin from '../../src/main.js';

declare module 'wdio-obsidian-service' {
	interface InstalledPlugins {
		memmaster: MemMasterPlugin;
	}
}
