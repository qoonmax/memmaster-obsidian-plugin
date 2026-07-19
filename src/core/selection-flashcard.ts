import { normalizePath, TFile, TFolder } from 'obsidian';
import type MemMasterPlugin from '../main';
import { PLUGIN_EVENTS } from './events';

function normalizeFolderPath(folderPath: string): string {
	const normalized = normalizePath(folderPath.trim()).replace(/^\/+|\/+$/g, '');
	return normalized === '.' ? '' : normalized;
}

async function ensureFolder(plugin: MemMasterPlugin, folderPath: string): Promise<string> {
	const cleanFolderPath = normalizeFolderPath(folderPath);
	if (!cleanFolderPath) {
		return '';
	}

	let currentPath = '';
	for (const segment of cleanFolderPath.split('/')) {
		currentPath = currentPath ? `${currentPath}/${segment}` : segment;
		const existing = plugin.app.vault.getAbstractFileByPath(currentPath);

		if (!existing) {
			await plugin.app.vault.createFolder(currentPath);
			continue;
		}

		if (!(existing instanceof TFolder)) {
			throw new Error(`"${currentPath}" is not a folder`);
		}
	}

	return cleanFolderPath;
}

function getDestinationFolder(plugin: MemMasterPlugin, sourceFile: TFile | null): string {
	if (plugin.settings.sourceMode === 'folder') {
		return plugin.settings.folderName || 'Flashcards';
	}

	return sourceFile?.parent?.path ?? '';
}

function getSelectionFlashcardTitle(sourceFile: TFile | null, fallbackTitle: string): string {
	return sourceFile?.basename || fallbackTitle;
}

function buildSelectionFlashcardContent(plugin: MemMasterPlugin, selectedText: string): string {
	if (plugin.settings.sourceMode !== 'tag') {
		return selectedText;
	}

	const tagName = (plugin.settings.tagName || 'flashcard').replace(/^#+/, '') || 'flashcard';
	const tag = `#${tagName}`;
	const escapedTag = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const tagRegex = new RegExp(`(^|\\s)${escapedTag}(\\b|$)`, 'i');

	return tagRegex.test(selectedText) ? selectedText : `${tag}\n\n${selectedText}`;
}

function getUniqueCardPath(plugin: MemMasterPlugin, folderPath: string, title: string): string {
	const pathPrefix = folderPath ? `${folderPath}/` : '';
	let candidatePath = `${pathPrefix}${title}.md`;
	let suffix = 2;

	while (plugin.app.vault.getAbstractFileByPath(candidatePath)) {
		candidatePath = `${pathPrefix}${title} ${suffix}.md`;
		suffix++;
	}

	return candidatePath;
}

export async function createFlashcardFromSelection(
	plugin: MemMasterPlugin,
	selection: string,
	sourceFile: TFile | null
): Promise<TFile> {
	if (!selection.trim()) {
		throw new Error(plugin.i18n.t('notices.noTextSelected'));
	}

	const selectedText = selection
		.replace(/^(?:[\t ]*\r?\n)+/, '')
		.replace(/(?:\r?\n[\t ]*)+$/, '');

	const folderPath = await ensureFolder(plugin, getDestinationFolder(plugin, sourceFile));
	const title = getSelectionFlashcardTitle(
		sourceFile,
		plugin.i18n.t('flashcardCreation.defaultName')
	);
	const path = getUniqueCardPath(plugin, folderPath, title);
	const file = await plugin.app.vault.create(
		path,
		buildSelectionFlashcardContent(plugin, selectedText)
	);

	plugin.events.trigger(PLUGIN_EVENTS.CARD_UPDATED);
	return file;
}
