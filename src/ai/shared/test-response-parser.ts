import type { MemMasterTestData, TestOption } from '../../core/tests';
import { AiProviderError } from '../ai-provider-errors';
import { MAX_QUESTION_LENGTH } from './test-schema';

function sanitizeGeneratedText(text: string): string {
	return text.replace(/```/g, '` ` `').trim();
}

function sanitizeGeneratedQuestion(question: string): string {
	let cleanQuestion = sanitizeGeneratedText(question).replace(/\s+/g, ' ');
	const rephraseIndex = cleanQuestion.toLowerCase().lastIndexOf('so rephrase:');

	if (rephraseIndex !== -1) {
		cleanQuestion = cleanQuestion.substring(rephraseIndex + 'so rephrase:'.length).trim();
	}

	const metaIndex = cleanQuestion.search(/\s*(\(|\b)(note|actually|however|the test checks|not in list)\b/i);
	if (metaIndex > 0) {
		cleanQuestion = cleanQuestion.substring(0, metaIndex).trim();
	}

	return cleanQuestion;
}

function getString(record: Record<string, unknown>, key: string): string {
	return typeof record[key] === 'string' ? record[key].trim() : '';
}

function normalizeGeneratedTest(value: unknown): MemMasterTestData | null {
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		return null;
	}

	const record = value as Record<string, unknown>;
	const rawOptions: unknown[] = Array.isArray(record.options)
		? record.options as unknown[]
		: [];
	const limitedOptions = rawOptions.slice(0, 4);
	const options: TestOption[] = [];

	for (let index = 0; index < limitedOptions.length; index++) {
		const rawOption = limitedOptions[index];
		if (!rawOption || typeof rawOption !== 'object' || Array.isArray(rawOption)) {
			continue;
		}

		const option = rawOption as Record<string, unknown>;
		const id = getString(option, 'id').toUpperCase() || String.fromCharCode(65 + index);
		options.push({ id, text: sanitizeGeneratedText(getString(option, 'text')) });
	}

	return {
		question: sanitizeGeneratedQuestion(getString(record, 'question')),
		options,
		correctOptionId: getString(record, 'correctOptionId').toUpperCase(),
		explanation: sanitizeGeneratedText(getString(record, 'explanation')),
	};
}

function isValidGeneratedTest(test: MemMasterTestData): boolean {
	const optionIds = test.options.map((option) => option.id);

	return Boolean(
		test.question
		&& test.question.length <= MAX_QUESTION_LENGTH
		&& test.options.length === 4
		&& test.options.every((option) => option.id && option.text)
		&& ['A', 'B', 'C', 'D'].every((id, index) => optionIds[index] === id)
		&& test.options.some((option) => option.id === test.correctOptionId)
	);
}

export function parseGeneratedTests(rawJson: string): MemMasterTestData[] {
	let parsed: unknown;

	try {
		parsed = JSON.parse(rawJson) as unknown;
	} catch (error) {
		throw new AiProviderError('invalid_response', 'The AI provider returned invalid JSON', error);
	}

	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		throw new AiProviderError('invalid_response', 'The AI provider returned an invalid response object');
	}

	const tests = (parsed as Record<string, unknown>).tests;
	if (!Array.isArray(tests)) {
		throw new AiProviderError('invalid_response', 'The AI provider response does not contain a tests array');
	}

	return tests
		.map(normalizeGeneratedTest)
		.filter((test): test is MemMasterTestData => test !== null && isValidGeneratedTest(test));
}
