import type { MemMasterTestData } from '../../core/tests';
import type { AiProvider } from '../ai-provider';
import { AiProviderError, isAiProviderError } from '../ai-provider-errors';
import { isValidLocalAiTimeout, MAX_LOCAL_AI_TIMEOUT_SECONDS, MIN_LOCAL_AI_TIMEOUT_SECONDS } from '../local-ai-config';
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
	defaultAiRequestExecutor,
	executeAiRequest,
	parseModelsResponse,
	type AiHttpResponse,
	type AiRequestExecutor,
} from '../shared/http';
import { buildLocalAiApiUrl, isValidLocalAiBaseUrl } from '../shared/local-ai-url';
import {
	explicitlyRejectsResponseFormat,
	extractChatCompletionText,
	isChatCompletionTruncated,
} from '../shared/openai-compatible';
import { buildGenerationPrompt, buildRevisionPrompt, SYSTEM_PROMPT } from '../shared/test-prompts';
import { parseGeneratedTests } from '../shared/test-response-parser';

export interface LocalAiProviderConfig {
	baseUrl: string;
	model: string;
	apiKey: string;
	timeoutSeconds: number;
}

const DEFAULT_LOCAL_AI_MAX_TOKENS = 4500;
const EXTENDED_LOCAL_AI_MAX_TOKENS = 10000;

export class LocalAiProvider implements AiProvider {
	readonly id = 'local' as const;
	readonly capabilities: AiProviderCapabilities = {
		modelListing: true,
		structuredOutput: true,
		thinkingMode: false,
	};

	constructor(
		private readonly config: LocalAiProviderConfig,
		private readonly requestExecutor: AiRequestExecutor = defaultAiRequestExecutor
	) {}

	isConfigured(): boolean {
		return Boolean(
			this.config.model.trim()
			&& isValidLocalAiBaseUrl(this.config.baseUrl)
			&& isValidLocalAiTimeout(this.config.timeoutSeconds)
		);
	}

	generateTests(request: GenerateTestsRequest, signal?: AbortSignal): Promise<MemMasterTestData[]> {
		return this.requestTests(buildGenerationPrompt(request), signal);
	}

	editTest(request: EditTestRequest, signal?: AbortSignal): Promise<MemMasterTestData[]> {
		return this.requestTests(buildRevisionPrompt(request), signal);
	}

	async listModels(signal?: AbortSignal): Promise<AiModel[]> {
		this.assertBaseUrlAndTimeout();
		const response = await executeAiRequest({
			url: buildLocalAiApiUrl(this.config.baseUrl, 'models'),
			method: 'GET',
			headers: createJsonHeaders(this.config.apiKey),
			throw: false,
		}, this.timeoutMs, signal, this.requestExecutor);

		return parseModelsResponse(response, 'Local AI');
	}

	async testConnection(signal?: AbortSignal): Promise<AiConnectionResult> {
		this.assertConfigured();
		const startedAt = Date.now();

		try {
			const models = await this.listModels(signal);
			const selectedModelAvailable = models.some((model) => model.id === this.config.model.trim());
			return {
				ok: selectedModelAvailable,
				latencyMs: Date.now() - startedAt,
				selectedModelAvailable,
			};
		} catch (error) {
			if (
				isAiProviderError(error)
				&& ['request_cancelled', 'request_timeout', 'invalid_configuration']
					.includes(error.code)
			) {
				throw error;
			}
		}

		const response = await this.requestChatCompletion({
			model: this.config.model.trim(),
			messages: [{ role: 'user', content: 'Reply with OK.' }],
			stream: false,
			max_tokens: 8,
		}, signal);
		assertSuccessfulResponse(response, 'Local AI', 'connection_failed');
		extractChatCompletionText(response, 'Local AI');

		return {
			ok: true,
			latencyMs: Date.now() - startedAt,
			selectedModelAvailable: true,
		};
	}

	private get timeoutMs(): number {
		return this.config.timeoutSeconds * 1000;
	}

	private async requestTests(userPrompt: string, signal?: AbortSignal): Promise<MemMasterTestData[]> {
		this.assertConfigured();
		const body: Record<string, unknown> = {
			model: this.config.model.trim(),
			messages: [
				{ role: 'system', content: SYSTEM_PROMPT },
				{ role: 'user', content: userPrompt },
			],
			response_format: { type: 'json_object' },
			stream: false,
			max_tokens: DEFAULT_LOCAL_AI_MAX_TOKENS,
		};
		let activeBody = body;
		let response = await this.requestChatCompletion(body, signal);

		if (explicitlyRejectsResponseFormat(response)) {
			const retryBody = { ...body };
			delete retryBody.response_format;
			activeBody = retryBody;
			response = await this.requestChatCompletion(retryBody, signal);
		}

		if (isChatCompletionTruncated(response)) {
			const extendedBody = {
				...activeBody,
				max_tokens: EXTENDED_LOCAL_AI_MAX_TOKENS,
			};
			response = await this.requestChatCompletion(extendedBody, signal);
		}

		assertSuccessfulResponse(response, 'Local AI');
		return parseGeneratedTests(extractChatCompletionText(response, 'Local AI'));
	}

	private requestChatCompletion(body: Record<string, unknown>, signal?: AbortSignal): Promise<AiHttpResponse> {
		return executeAiRequest({
			url: buildLocalAiApiUrl(this.config.baseUrl, 'chat/completions'),
			method: 'POST',
			headers: createJsonHeaders(this.config.apiKey),
			body: JSON.stringify(body),
			throw: false,
		}, this.timeoutMs, signal, this.requestExecutor);
	}

	private assertBaseUrlAndTimeout(): void {
		if (!isValidLocalAiBaseUrl(this.config.baseUrl)) {
			throw new AiProviderError('invalid_configuration', 'Local AI base URL is invalid');
		}
		if (!isValidLocalAiTimeout(this.config.timeoutSeconds)) {
			throw new AiProviderError(
				'invalid_configuration',
				`Local AI timeout must be between ${MIN_LOCAL_AI_TIMEOUT_SECONDS} and ${MAX_LOCAL_AI_TIMEOUT_SECONDS} seconds`
			);
		}
	}

	private assertConfigured(): void {
		this.assertBaseUrlAndTimeout();
		if (!this.config.model.trim()) {
			throw new AiProviderError('invalid_configuration', 'Local AI model is missing');
		}
	}
}
