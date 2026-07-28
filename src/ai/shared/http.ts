import { requestUrl, RequestUrlParam } from 'obsidian';
import { AiProviderError, AiProviderErrorCode, isAiProviderError } from '../ai-provider-errors';
import type { AiModel } from '../ai-provider-types';

export interface AiHttpResponse {
	status: number;
	headers: Record<string, string>;
	json: unknown;
	text: string;
}

export type AiRequestExecutor = (request: RequestUrlParam) => Promise<AiHttpResponse>;

export const DEFAULT_AI_TIMEOUT_MS = 120_000;

export const defaultAiRequestExecutor: AiRequestExecutor = (request) => requestUrl(request);

function getTransportErrorMessage(error: unknown): string {
	if (!(error instanceof Error)) {
		return 'The AI provider could not be reached';
	}

	const message = error.message.replace(/\s+/g, ' ').trim();
	return message ? message.slice(0, 240) : 'The AI provider could not be reached';
}

export async function executeAiRequest(
	request: RequestUrlParam,
	timeoutMs: number,
	signal?: AbortSignal,
	executor: AiRequestExecutor = defaultAiRequestExecutor
): Promise<AiHttpResponse> {
	if (signal?.aborted) {
		throw new AiProviderError('request_cancelled', 'The AI request was cancelled');
	}

	let timeoutId: number | undefined;
	let abortHandler: (() => void) | undefined;
	const racers: Array<Promise<AiHttpResponse>> = [Promise.resolve().then(() => executor(request))];

	if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
		racers.push(new Promise<AiHttpResponse>((_resolve, reject) => {
			timeoutId = window.setTimeout(() => {
				reject(new AiProviderError('request_timeout', 'The AI provider request timed out'));
			}, timeoutMs);
		}));
	}

	if (signal) {
		racers.push(new Promise<AiHttpResponse>((_resolve, reject) => {
			abortHandler = () => reject(new AiProviderError('request_cancelled', 'The AI request was cancelled'));
			signal.addEventListener('abort', abortHandler, { once: true });
		}));
	}

	try {
		return await Promise.race(racers);
	} catch (error) {
		if (isAiProviderError(error)) {
			throw error;
		}

		throw new AiProviderError('connection_failed', getTransportErrorMessage(error), error);
	} finally {
		if (timeoutId !== undefined) {
			window.clearTimeout(timeoutId);
		}
		if (signal && abortHandler) {
			signal.removeEventListener('abort', abortHandler);
		}
	}
}

export function getJsonObject(response: AiHttpResponse): Record<string, unknown> | null {
	let responseJson: unknown;

	try {
		responseJson = response.json;
	} catch {
		responseJson = null;
	}

	if (responseJson && typeof responseJson === 'object' && !Array.isArray(responseJson)) {
		return responseJson as Record<string, unknown>;
	}

	if (!response.text.trim()) {
		return null;
	}

	try {
		const parsed = JSON.parse(response.text) as unknown;
		return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
			? parsed as Record<string, unknown>
			: null;
	} catch {
		return null;
	}
}

export function getResponseErrorMessage(response: AiHttpResponse, fallback: string): string {
	const json = getJsonObject(response);
	const error = json?.error;
	let message = '';

	if (error && typeof error === 'object' && !Array.isArray(error)) {
		const errorMessage = (error as Record<string, unknown>).message;
		message = typeof errorMessage === 'string' ? errorMessage : '';
	} else if (typeof error === 'string') {
		message = error;
	}

	if (!message && response.status >= 400) {
		message = response.text;
	}

	const cleanMessage = message.replace(/\s+/g, ' ').trim();
	return cleanMessage ? cleanMessage.slice(0, 240) : fallback;
}

export function createHttpError(
	response: AiHttpResponse,
	providerName: string,
	fallbackCode: AiProviderErrorCode = 'provider_error'
): AiProviderError {
	const message = getResponseErrorMessage(response, `${providerName} request failed with status ${response.status}`);
	const normalizedMessage = message.toLowerCase();
	let code = fallbackCode;

	if (response.status === 401 || response.status === 403) {
		code = 'authentication_failed';
	} else if (response.status === 408 || response.status === 504) {
		code = 'request_timeout';
	} else if (
		response.status === 413
		|| normalizedMessage.includes('context length')
		|| normalizedMessage.includes('context_length')
		|| normalizedMessage.includes('maximum context')
	) {
		code = 'context_length_exceeded';
	} else if (
		(response.status === 404 && normalizedMessage.includes('model'))
		|| normalizedMessage.includes('model not found')
		|| normalizedMessage.includes('no such model')
		|| normalizedMessage.includes('unknown model')
	) {
		code = 'model_not_found';
	}

	return new AiProviderError(code, message);
}

export function assertSuccessfulResponse(
	response: AiHttpResponse,
	providerName: string,
	fallbackCode: AiProviderErrorCode = 'provider_error'
): void {
	if (response.status < 200 || response.status >= 300) {
		throw createHttpError(response, providerName, fallbackCode);
	}
}

export function parseModelsResponse(response: AiHttpResponse, providerName: string): AiModel[] {
	assertSuccessfulResponse(response, providerName, 'unsupported_feature');
	const json = getJsonObject(response);
	const data = json?.data;

	if (!Array.isArray(data)) {
		throw new AiProviderError('invalid_response', `${providerName} returned an invalid models response`);
	}

	const models: AiModel[] = [];

	for (const item of data as unknown[]) {
		if (!item || typeof item !== 'object' || Array.isArray(item)) {
			continue;
		}

		const record = item as Record<string, unknown>;
		if (typeof record.id !== 'string' || !record.id.trim()) {
			continue;
		}

		models.push({
			id: record.id.trim(),
			...(typeof record.name === 'string' && record.name.trim() ? { name: record.name.trim() } : {}),
		});
	}

	return models;
}

export function createJsonHeaders(apiKey: string): Record<string, string> {
	const headers: Record<string, string> = {
		'Content-Type': 'application/json',
	};
	const cleanApiKey = apiKey.trim();

	if (cleanApiKey) {
		headers.Authorization = `Bearer ${cleanApiKey}`;
	}

	return headers;
}
