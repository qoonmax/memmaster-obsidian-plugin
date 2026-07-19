import type { MemMasterTestData } from '../../core/tests';
import type { AiProvider } from '../ai-provider';
import { AiProviderError } from '../ai-provider-errors';
import type {
	AiConnectionResult,
	AiModel,
	AiProviderCapabilities,
	EditTestRequest,
	GenerateTestsRequest,
} from '../ai-provider-types';
import {
	assertSuccessfulResponse,
	createJsonHeaders,
	DEFAULT_AI_TIMEOUT_MS,
	defaultAiRequestExecutor,
	executeAiRequest,
	parseModelsResponse,
	type AiRequestExecutor,
} from '../shared/http';
import { extractChatCompletionText } from '../shared/openai-compatible';
import { buildGenerationPrompt, buildRevisionPrompt, SYSTEM_PROMPT } from '../shared/test-prompts';
import { parseGeneratedTests } from '../shared/test-response-parser';

const DEEPSEEK_CHAT_COMPLETIONS_URL = 'https://api.deepseek.com/chat/completions';
const DEEPSEEK_MODELS_URL = 'https://api.deepseek.com/models';

export interface DeepSeekProviderConfig {
	apiKey: string;
	model: string;
	thinkingEnabled: boolean;
}

export class DeepSeekProvider implements AiProvider {
	readonly id = 'deepseek' as const;
	readonly capabilities: AiProviderCapabilities = {
		modelListing: true,
		structuredOutput: true,
		thinkingMode: true,
	};

	constructor(
		private readonly config: DeepSeekProviderConfig,
		private readonly requestExecutor: AiRequestExecutor = defaultAiRequestExecutor
	) {}

	isConfigured(): boolean {
		return Boolean(this.config.apiKey.trim() && this.config.model.trim());
	}

	generateTests(request: GenerateTestsRequest, signal?: AbortSignal): Promise<MemMasterTestData[]> {
		return this.requestTests(buildGenerationPrompt(request), signal);
	}

	editTest(request: EditTestRequest, signal?: AbortSignal): Promise<MemMasterTestData[]> {
		return this.requestTests(buildRevisionPrompt(request), signal);
	}

	async listModels(signal?: AbortSignal): Promise<AiModel[]> {
		this.assertApiKey();
		const response = await executeAiRequest({
			url: DEEPSEEK_MODELS_URL,
			method: 'GET',
			headers: createJsonHeaders(this.config.apiKey),
			throw: false,
		}, DEFAULT_AI_TIMEOUT_MS, signal, this.requestExecutor);

		return parseModelsResponse(response, 'DeepSeek');
	}

	async testConnection(signal?: AbortSignal): Promise<AiConnectionResult> {
		this.assertConfigured();
		const startedAt = Date.now();
		const models = await this.listModels(signal);
		const selectedModelAvailable = models.some((model) => model.id === this.config.model.trim());

		return {
			ok: selectedModelAvailable,
			latencyMs: Date.now() - startedAt,
			selectedModelAvailable,
		};
	}

	private async requestTests(userPrompt: string, signal?: AbortSignal): Promise<MemMasterTestData[]> {
		this.assertConfigured();
		const response = await executeAiRequest({
			url: DEEPSEEK_CHAT_COMPLETIONS_URL,
			method: 'POST',
			headers: createJsonHeaders(this.config.apiKey),
			body: JSON.stringify({
				model: this.config.model.trim(),
				messages: [
					{ role: 'system', content: SYSTEM_PROMPT },
					{ role: 'user', content: userPrompt },
				],
				response_format: { type: 'json_object' },
				thinking: { type: this.config.thinkingEnabled ? 'enabled' : 'disabled' },
				stream: false,
				max_tokens: this.config.thinkingEnabled ? 10000 : 4500,
			}),
			throw: false,
		}, DEFAULT_AI_TIMEOUT_MS, signal, this.requestExecutor);

		assertSuccessfulResponse(response, 'DeepSeek');
		return parseGeneratedTests(extractChatCompletionText(response, 'DeepSeek'));
	}

	private assertApiKey(): void {
		if (!this.config.apiKey.trim()) {
			throw new AiProviderError('invalid_configuration', 'DeepSeek API key is missing');
		}
	}

	private assertConfigured(): void {
		this.assertApiKey();
		if (!this.config.model.trim()) {
			throw new AiProviderError('invalid_configuration', 'DeepSeek model is missing');
		}
	}
}
