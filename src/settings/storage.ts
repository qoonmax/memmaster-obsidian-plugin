import {Plugin} from 'obsidian';

interface MemMasterPluginSettings {
	fsrsMigrationVersion: string;
	sourceMode: 'tag' | 'folder';
	tagName: string;
	folderName: string;
	isBlurFlashcardText: boolean;
	openInPreviewMode: boolean;
	testsEnabled: boolean;
	autoGenerateTestsOnFirstReview: boolean;
	aiProvider: 'openai' | 'deepseek';
	openaiApiKey: string;
	openaiModel: string;
	deepseekApiKey: string;
	deepseekModel: string;
	deepseekThinkingEnabled: boolean;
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
	testsFolderName: 'memmaster_tests',
	testClientPrompt: DEFAULT_TEST_CLIENT_PROMPT,
};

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
		aiProvider: data?.aiProvider ?? DEFAULT_SETTINGS.aiProvider,
		openaiApiKey: data?.openaiApiKey ?? DEFAULT_SETTINGS.openaiApiKey,
		openaiModel: data?.openaiModel?.trim() ? data.openaiModel : DEFAULT_SETTINGS.openaiModel,
		deepseekApiKey: data?.deepseekApiKey ?? DEFAULT_SETTINGS.deepseekApiKey,
		deepseekModel: data?.deepseekModel?.trim() ? data.deepseekModel : DEFAULT_SETTINGS.deepseekModel,
		deepseekThinkingEnabled: data?.deepseekThinkingEnabled ?? DEFAULT_SETTINGS.deepseekThinkingEnabled,
		testsFolderName: data?.testsFolderName?.trim() ? data.testsFolderName : DEFAULT_SETTINGS.testsFolderName,
		testClientPrompt: normalizeTestClientPrompt(data?.testClientPrompt),
	};
}

async function saveSettings(plugin: Plugin, settings: MemMasterPluginSettings): Promise<void> {
	await plugin.saveData(settings);
}

export type { MemMasterPluginSettings };
export {
	DEEPSEEK_MODEL_OPTIONS,
	DEFAULT_SETTINGS,
	DEFAULT_TEST_CLIENT_PROMPT,
	OPENAI_MODEL_OPTIONS,
	loadSettings,
	saveSettings
};
