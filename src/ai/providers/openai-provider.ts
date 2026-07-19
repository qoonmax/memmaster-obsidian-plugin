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
	getJsonObject,
	parseModelsResponse,
	type AiRequestExecutor,
} from '../shared/http';
import { buildGenerationPrompt, buildRevisionPrompt, SYSTEM_PROMPT } from '../shared/test-prompts';
import { parseGeneratedTests } from '../shared/test-response-parser';
import { MEMMASTER_TESTS_JSON_SCHEMA } from '../shared/test-schema';

const OPENAI_RESPONSES_URL = 'https://api.openai.com/v1/responses';
const OPENAI_MODELS_URL = 'https://api.openai.com/v1/models';

export interface OpenAiProviderConfig {
	apiKey: string;
	model: string;
}

export class OpenAiProvider implements AiProvider {
	readonly id = 'openai' as const;
	readonly capabilities: AiProviderCapabilities = {
		modelListing: true,
		structuredOutput: true,
		thinkingMode: false,
	};

	constructor(
		private readonly config: OpenAiProviderConfig,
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
			url: OPENAI_MODELS_URL,
			method: 'GET',
			headers: createJsonHeaders(this.config.apiKey),
			throw: false,
		}, DEFAULT_AI_TIMEOUT_MS, signal, this.requestExecutor);

		return parseModelsResponse(response, 'OpenAI');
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
			url: OPENAI_RESPONSES_URL,
			method: 'POST',
			headers: createJsonHeaders(this.config.apiKey),
			body: JSON.stringify({
				model: this.config.model.trim(),
				input: userPrompt,
				instructions: SYSTEM_PROMPT,
				max_output_tokens: 4500,
				store: false,
				text: {
					format: {
						type: 'json_schema',
						name: 'memmaster_tests',
						strict: true,
						schema: MEMMASTER_TESTS_JSON_SCHEMA,
					},
				},
			}),
			throw: false,
		}, DEFAULT_AI_TIMEOUT_MS, signal, this.requestExecutor);

		assertSuccessfulResponse(response, 'OpenAI');
		const text = this.extractResponseText(response);
		return parseGeneratedTests(text);
	}

	private extractResponseText(response: Awaited<ReturnType<typeof executeAiRequest>>): string {
		const json = getJsonObject(response);
		if (typeof json?.output_text === 'string' && json.output_text.trim()) {
			return json.output_text;
		}

		const output = json?.output;
		if (Array.isArray(output)) {
			for (const item of output) {
				if (!item || typeof item !== 'object' || Array.isArray(item)) {
					continue;
				}
				const content = (item as Record<string, unknown>).content;
				if (!Array.isArray(content)) {
					continue;
				}
				for (const part of content) {
					if (!part || typeof part !== 'object' || Array.isArray(part)) {
						continue;
					}
					const record = part as Record<string, unknown>;
					if (record.type === 'output_text' && typeof record.text === 'string' && record.text.trim()) {
						return record.text;
					}
				}
			}
		}

		throw new AiProviderError('empty_response', 'OpenAI returned an empty response');
	}

	private assertApiKey(): void {
		if (!this.config.apiKey.trim()) {
			throw new AiProviderError('invalid_configuration', 'OpenAI API key is missing');
		}
	}

	private assertConfigured(): void {
		this.assertApiKey();
		if (!this.config.model.trim()) {
			throw new AiProviderError('invalid_configuration', 'OpenAI model is missing');
		}
	}
}
