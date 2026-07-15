import { copyFile, mkdir, rm } from 'node:fs/promises';
import { URL } from 'node:url';

const projectRoot = new URL('../../', import.meta.url);
const outputDirectory = new URL('../../.e2e-plugin/', import.meta.url);

await rm(outputDirectory, { recursive: true, force: true });
await mkdir(outputDirectory, { recursive: true });

for (const fileName of ['main.js', 'manifest.json', 'styles.css']) {
	await copyFile(
		new URL(fileName, projectRoot),
		new URL(fileName, outputDirectory),
	);
}
