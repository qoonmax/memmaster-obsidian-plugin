import {Plugin} from 'obsidian';
import type { AiProviderId } from '../ai/ai-provider-types';
import {
	MAX_LOCAL_AI_TIMEOUT_SECONDS,
	MIN_LOCAL_AI_TIMEOUT_SECONDS,
} from '../ai/local-ai-config';

export interface MemMasterPluginSettings {
	fsrsMigrationVersion: string;
	sourceMode: 'tag' | 'folder';
	tagName: string;
	folderName: string;
	isBlurFlashcardText: boolean;
	openInPreviewMode: boolean;
	testsEnabled: boolean;
	autoGenerateTestsOnFirstReview: boolean;
	aiProvider: AiProviderId;
	openaiApiKey: string;
	openaiModel: string;
	deepseekApiKey: string;
	deepseekModel: string;
	deepseekThinkingEnabled: boolean;
	localAiBaseUrl: string;
	localAiModel: string;
	localAiApiKey: string;
	localAiTimeoutSeconds: number;
	testsFolderName: string;
	testClientPrompt: string;
}

const OPENAI_MODEL_OPTIONS = [
	'gpt-5-mini',
	'gpt-5.2',
	'gpt-5.1',
	'gpt-5',
	'gpt-5-nano',
	'gpt-4.1-mini',
];

const DEEPSEEK_MODEL_OPTIONS = [
	'deepseek-v4-flash',
	'deepseek-v4-pro',
];

const LEGACY_DEFAULT_TEST_CLIENT_PROMPTS = [
	[
		'Generate up to 3 tests for one source card.',
		'Each question must be exactly one sentence and no more than 120 characters.',
		'Prefer practical recall questions over vague or trick questions.',
		'Use the same language as the source card.',
		'Keep answer options short, clear, and mutually exclusive.',
		'Make distractors plausible but clearly incorrect.',
	].join('\n'),
	[
		'Decide how many tests are necessary for one source card.',
		'Generate only as many tests as are useful and non-duplicative: one test is enough for a simple card, while cards with several distinct important facts or concepts may need several tests.',
		'Do not duplicate existing test questions listed in the request.',
		'For simple one-fact cards, generate exactly one test; if that fact is already covered by an existing question, generate none.',
		'Each question must be exactly one sentence and no more than 120 characters.',
		'Prefer practical recall questions over vague or trick questions.',
		'Choose the output language from the card context. For vocabulary or language-learning cards, write the question and explanation in the translation/explanation language, not in the language being learned.',
		'Keep answer options short, clear, and mutually exclusive.',
		'Make distractors plausible but clearly incorrect.',
	].join('\n'),
];

const DEFAULT_TEST_CLIENT_PROMPT = '';

const DEFAULT_SETTINGS: MemMasterPluginSettings = {
	fsrsMigrationVersion: '',
	sourceMode: 'tag',
	tagName: 'flashcard',
	folderName: 'Flashcards',
	isBlurFlashcardText: true,
	openInPreviewMode: true,
	testsEnabled: false,
	autoGenerateTestsOnFirstReview: false,
	aiProvider: 'openai',
	openaiApiKey: '',
	openaiModel: OPENAI_MODEL_OPTIONS[0],
	deepseekApiKey: '',
	deepseekModel: DEEPSEEK_MODEL_OPTIONS[0],
	deepseekThinkingEnabled: false,
	localAiBaseUrl: 'http://127.0.0.1:11434/v1',
	localAiModel: '',
	localAiApiKey: '',
	localAiTimeoutSeconds: 120,
	testsFolderName: 'memmaster_tests',
	testClientPrompt: DEFAULT_TEST_CLIENT_PROMPT,
};

function normalizeAiProvider(value: AiProviderId | undefined): AiProviderId {
	return value === 'openai' || value === 'deepseek' || value === 'local'
		? value
		: DEFAULT_SETTINGS.aiProvider;
}

export function normalizeLocalAiTimeoutSeconds(value: number | undefined): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) {
		return DEFAULT_SETTINGS.localAiTimeoutSeconds;
	}

	return Math.min(
		MAX_LOCAL_AI_TIMEOUT_SECONDS,
		Math.max(MIN_LOCAL_AI_TIMEOUT_SECONDS, Math.round(value))
	);
}

function normalizePromptForComparison(prompt: string): string {
	return prompt.replace(/\r\n/g, '\n').trim();
}

function normalizeTestClientPrompt(testClientPrompt: string | undefined): string {
	if (testClientPrompt === undefined) {
		return DEFAULT_TEST_CLIENT_PROMPT;
	}

	const normalizedPrompt = normalizePromptForComparison(testClientPrompt);
	const isLegacyDefaultPrompt = LEGACY_DEFAULT_TEST_CLIENT_PROMPTS
		.some((legacyPrompt) => normalizedPrompt === normalizePromptForComparison(legacyPrompt));

	if (isLegacyDefaultPrompt) {
		return DEFAULT_TEST_CLIENT_PROMPT;
	}

	return testClientPrompt;
}

// Exported functions for managing settings
async function loadSettings(plugin: Plugin): Promise<MemMasterPluginSettings> {
	const data = await plugin.loadData() as Partial<MemMasterPluginSettings> | null;

	return {
		fsrsMigrationVersion: data?.fsrsMigrationVersion ?? DEFAULT_SETTINGS.fsrsMigrationVersion,
		sourceMode: data?.sourceMode ?? DEFAULT_SETTINGS.sourceMode,
		tagName: data?.tagName ?? DEFAULT_SETTINGS.tagName,
		folderName: data?.folderName ?? DEFAULT_SETTINGS.folderName,
		isBlurFlashcardText: data?.isBlurFlashcardText ?? DEFAULT_SETTINGS.isBlurFlashcardText,
		openInPreviewMode: data?.openInPreviewMode ?? DEFAULT_SETTINGS.openInPreviewMode,
		testsEnabled: data?.testsEnabled ?? DEFAULT_SETTINGS.testsEnabled,
		autoGenerateTestsOnFirstReview: data?.autoGenerateTestsOnFirstReview ?? DEFAULT_SETTINGS.autoGenerateTestsOnFirstReview,
		aiProvider: normalizeAiProvider(data?.aiProvider),
		openaiApiKey: data?.openaiApiKey ?? DEFAULT_SETTINGS.openaiApiKey,
		openaiModel: data?.openaiModel?.trim() ? data.openaiModel : DEFAULT_SETTINGS.openaiModel,
		deepseekApiKey: data?.deepseekApiKey ?? DEFAULT_SETTINGS.deepseekApiKey,
		deepseekModel: data?.deepseekModel?.trim() ? data.deepseekModel : DEFAULT_SETTINGS.deepseekModel,
		deepseekThinkingEnabled: data?.deepseekThinkingEnabled ?? DEFAULT_SETTINGS.deepseekThinkingEnabled,
		localAiBaseUrl: data?.localAiBaseUrl ?? DEFAULT_SETTINGS.localAiBaseUrl,
		localAiModel: data?.localAiModel ?? DEFAULT_SETTINGS.localAiModel,
		localAiApiKey: data?.localAiApiKey ?? DEFAULT_SETTINGS.localAiApiKey,
		localAiTimeoutSeconds: normalizeLocalAiTimeoutSeconds(data?.localAiTimeoutSeconds),
		testsFolderName: data?.testsFolderName?.trim() ? data.testsFolderName : DEFAULT_SETTINGS.testsFolderName,
		testClientPrompt: normalizeTestClientPrompt(data?.testClientPrompt),
	};
}

async function saveSettings(plugin: Plugin, settings: MemMasterPluginSettings): Promise<void> {
	await plugin.saveData(settings);
}

export {
	DEEPSEEK_MODEL_OPTIONS,
	DEFAULT_SETTINGS,
	DEFAULT_TEST_CLIENT_PROMPT,
	OPENAI_MODEL_OPTIONS,
	loadSettings,
	saveSettings
};
