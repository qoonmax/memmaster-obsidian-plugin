import { AiProviderError } from '../ai-provider-errors';
import type { AiHttpResponse } from './http';
import { getJsonObject, getResponseErrorMessage } from './http';

export function isChatCompletionTruncated(response: AiHttpResponse): boolean {
	const json = getJsonObject(response);
	const choices = json?.choices;
	const firstChoice: unknown = Array.isArray(choices) ? (choices as unknown[])[0] : null;
	return Boolean(
		firstChoice
		&& typeof firstChoice === 'object'
		&& !Array.isArray(firstChoice)
		&& (firstChoice as Record<string, unknown>).finish_reason === 'length'
	);
}

export function extractChatCompletionText(response: AiHttpResponse, providerName: string): string {
	if (isChatCompletionTruncated(response)) {
		throw new AiProviderError(
			'output_limit_exceeded',
			`${providerName} used all output tokens before returning the final JSON`
		);
	}

	const json = getJsonObject(response);
	const choices = json?.choices;
	const firstChoice: unknown = Array.isArray(choices) ? (choices as unknown[])[0] : null;
	const message = firstChoice && typeof firstChoice === 'object' && !Array.isArray(firstChoice)
		? (firstChoice as Record<string, unknown>).message
		: null;
	const content = message && typeof message === 'object' && !Array.isArray(message)
		? (message as Record<string, unknown>).content
		: null;

	if (typeof content !== 'string' || !content.trim()) {
		throw new AiProviderError('empty_response', `${providerName} returned an empty response`);
	}

	return content;
}

export function explicitlyRejectsResponseFormat(response: AiHttpResponse): boolean {
	if (response.status >= 200 && response.status < 300) {
		return false;
	}

	const message = getResponseErrorMessage(response, '').toLowerCase();
	return message.includes('response_format')
		&& (
			message.includes('unsupported')
			|| message.includes('not support')
			|| message.includes('unknown')
			|| message.includes('unrecognized')
			|| message.includes('invalid')
			|| message.includes('must be')
		);
}
