export type AiProviderErrorCode =
	| 'invalid_configuration'
	| 'connection_failed'
	| 'request_timeout'
	| 'request_cancelled'
	| 'authentication_failed'
	| 'model_not_found'
	| 'context_length_exceeded'
	| 'output_limit_exceeded'
	| 'unsupported_feature'
	| 'empty_response'
	| 'invalid_response'
	| 'provider_error';

export class AiProviderError extends Error {
	readonly code: AiProviderErrorCode;
	readonly originalError?: unknown;

	constructor(code: AiProviderErrorCode, message: string, originalError?: unknown) {
		super(message);
		this.name = 'AiProviderError';
		this.code = code;
		this.originalError = originalError;
	}
}

export function isAiProviderError(error: unknown): error is AiProviderError {
	return error instanceof AiProviderError;
}

export function getLocalizedAiProviderError(
	error: unknown,
	translate: (key: string) => string
): string {
	if (!isAiProviderError(error)) {
		return error instanceof Error ? error.message : String(error);
	}

	const key = `notices.aiProviderErrors.${error.code}`;
	const localized = translate(key);
	if (localized === key) {
		return error.message;
	}

	if (
		(error.code === 'provider_error' || error.code === 'connection_failed')
		&& error.message
		&& error.message !== localized
	) {
		return `${localized}: ${error.message}`;
	}

	return localized;
}
