import type { MemMasterTestData } from '../core/tests';

export type AiProviderId = 'openai' | 'deepseek' | 'local';

export interface AiProviderCapabilities {
	modelListing: boolean;
	structuredOutput: boolean;
	thinkingMode: boolean;
}

export interface AiModel {
	id: string;
	name?: string;
}

export interface AiConnectionResult {
	ok: boolean;
	message?: string;
	latencyMs?: number;
	selectedModelAvailable?: boolean;
}

export interface GenerateTestsRequest {
	cardName: string;
	cardContent: string;
	clientPrompt: string;
	existingTestQuestions: string[];
}

export interface EditTestRequest {
	cardName: string;
	cardContent: string;
	clientPrompt: string;
	currentTest: MemMasterTestData;
	editInstruction: string;
}
