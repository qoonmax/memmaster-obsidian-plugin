import { Notice, TFile, TFolder } from 'obsidian';
import { createAiProvider } from '../ai/ai-provider-factory';
import { getLocalizedAiProviderError } from '../ai/ai-provider-errors';
import type { AiProviderId } from '../ai/ai-provider-types';
import { showPersistentErrorNotice } from '../error-notice';
import type MemMasterPlugin from '../main';
import {
	buildTestContent,
	getTestFilesForSourceCard,
	type MemMasterTestData,
	parseTestData,
	replaceTestDataInContent,
} from './tests';

function stripFrontmatter(content: string): string {
	return content.replace(/^---\n[\s\S]*?\n---/, '').trim();
}

export function isAiProviderConfigured(plugin: MemMasterPlugin): boolean {
	return createAiProvider(plugin.settings).isConfigured();
}

function sanitizeFileName(value: string): string {
	return value
		.replace(/[\\/:#^|\]]/g, ' ')
		.replace(/\[/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 80) || 'MemMaster test';
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function ensureFolder(plugin: MemMasterPlugin, folderPath: string): Promise<string> {
	const cleanPath = folderPath.trim().replace(/^\/+|\/+$/g, '') || 'memmaster_tests';
	const segments = cleanPath.split('/').filter(Boolean);
	let currentPath = '';

	for (const segment of segments) {
		currentPath = currentPath ? `${currentPath}/${segment}` : segment;
		const existing = plugin.app.vault.getAbstractFileByPath(currentPath);

		if (!existing) {
			try {
				await plugin.app.vault.createFolder(currentPath);
			} catch (error) {
				const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
				if (!message.includes('already exists')) {
					throw error;
				}
			}
			continue;
		}

		if (!(existing instanceof TFolder)) {
			throw new Error(`"${currentPath}" is not a folder`);
		}
	}

	return cleanPath;
}

function getUniquePath(plugin: MemMasterPlugin, folderPath: string, baseName: string): string {
	let index = 1;
	let path = `${folderPath}/${baseName}.md`;

	while (plugin.app.vault.getAbstractFileByPath(path)) {
		index++;
		path = `${folderPath}/${baseName} ${index}.md`;
	}

	return path;
}

async function getNextTestNumber(plugin: MemMasterPlugin, sourceFile: TFile): Promise<number> {
	const existingTests = await getTestFilesForSourceCard(plugin, sourceFile);
	const testNamePrefix = sanitizeFileName(`${sourceFile.basename} test`);
	const testNumberRegex = new RegExp(`^${escapeRegExp(testNamePrefix)} (\\d+)$`);
	const highestNamedNumber = existingTests.reduce((highestNumber, { file }) => {
		const match = file.basename.match(testNumberRegex);
		if (!match) {
			return highestNumber;
		}

		const testNumber = Number(match[1]);
		return Number.isFinite(testNumber) ? Math.max(highestNumber, testNumber) : highestNumber;
	}, 0);

	return Math.max(highestNamedNumber, existingTests.length) + 1;
}

async function saveGeneratedTests(
	plugin: MemMasterPlugin,
	sourceFile: TFile,
	tests: MemMasterTestData[],
	providerId: AiProviderId
): Promise<number> {
	const folderPath = await ensureFolder(plugin, plugin.settings.testsFolderName);
	const firstTestNumber = await getNextTestNumber(plugin, sourceFile);
	let createdCount = 0;

	for (let index = 0; index < tests.length; index++) {
		const baseName = sanitizeFileName(`${sourceFile.basename} test ${firstTestNumber + index}`);
		const path = getUniquePath(plugin, folderPath, baseName);
		const content = buildTestContent(tests[index], sourceFile, providerId);
		await plugin.app.vault.create(path, content);
		createdCount++;
	}

	return createdCount;
}

async function getExistingTestQuestions(plugin: MemMasterPlugin, sourceFile: TFile): Promise<string[]> {
	const existingTests = await getTestFilesForSourceCard(plugin, sourceFile);
	const questions = new Set<string>();

	existingTests.forEach(({ content }) => {
		const test = parseTestData(content);
		if (test?.question) {
			questions.add(test.question);
		}
	});

	return Array.from(questions);
}

export async function generateTestsFromCard(plugin: MemMasterPlugin, sourceFile: TFile): Promise<number> {
	const getNoticeLink = () => ({
		text: plugin.i18n.t('notices.testGenerationTarget', { name: sourceFile.basename }),
		href: sourceFile.path,
		onClick: () => plugin.app.workspace.openLinkText(sourceFile.path, '/', false),
	});

	if (!plugin.settings.testsEnabled) {
		const message = plugin.i18n.t('notices.testsDisabled');
		showPersistentErrorNotice(message, plugin.i18n.t('notices.dismiss'), getNoticeLink());
		return 0;
	}

	const provider = createAiProvider(plugin.settings);
	if (!provider.isConfigured()) {
		const message = plugin.i18n.t('notices.providerNotConfigured');
		showPersistentErrorNotice(message, plugin.i18n.t('notices.dismiss'), getNoticeLink());
		return 0;
	}

	new Notice(plugin.i18n.t('notices.testGenerationStarted'));

	try {
		const cardContent = stripFrontmatter(await plugin.app.vault.cachedRead(sourceFile));
		const existingTestQuestions = await getExistingTestQuestions(plugin, sourceFile);
		const tests = await provider.generateTests({
			cardName: sourceFile.basename,
			cardContent,
			clientPrompt: plugin.settings.testClientPrompt,
			existingTestQuestions,
		});

		if (tests.length === 0) {
			new Notice(plugin.i18n.t('notices.noNewTestsNeeded'));
			return 0;
		}

		const count = await saveGeneratedTests(plugin, sourceFile, tests, provider.id);
		new Notice(plugin.i18n.t('notices.testsGenerated', { count: count.toString() }));
		return count;
	} catch (error) {
		const message = getLocalizedAiProviderError(error, (key) => plugin.i18n.t(key));
		const localizedMessage = plugin.i18n.t('notices.testGenerationFailed', { message });
		showPersistentErrorNotice(localizedMessage, plugin.i18n.t('notices.dismiss'), getNoticeLink());
		return 0;
	}
}

export async function editTestWithAi(
	plugin: MemMasterPlugin,
	testFile: TFile,
	sourcePath: string,
	currentTest: MemMasterTestData,
	editInstruction: string
): Promise<MemMasterTestData> {
	const provider = createAiProvider(plugin.settings);
	if (!provider.isConfigured()) {
		throw new Error(plugin.i18n.t('notices.providerNotConfigured'));
	}

	const sourceFile = plugin.app.vault.getAbstractFileByPath(sourcePath);
	if (!(sourceFile instanceof TFile)) {
		throw new Error(plugin.i18n.t('notices.testEditSourceMissing'));
	}

	const cardContent = stripFrontmatter(await plugin.app.vault.cachedRead(sourceFile));
	let tests: MemMasterTestData[];

	try {
		tests = await provider.editTest({
			cardName: sourceFile.basename,
			cardContent,
			clientPrompt: plugin.settings.testClientPrompt,
			currentTest,
			editInstruction,
		});
	} catch (error) {
		throw new Error(getLocalizedAiProviderError(error, (key) => plugin.i18n.t(key)));
	}

	if (tests.length !== 1) {
		throw new Error(plugin.i18n.t('notices.testEditInvalidResponse'));
	}

	const updatedTest = tests[0];
	await plugin.app.vault.process(testFile, (content) => replaceTestDataInContent(content, updatedTest));

	return updatedTest;
}
