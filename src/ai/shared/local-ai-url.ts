import { AiProviderError } from '../ai-provider-errors';

export function normalizeLocalAiBaseUrl(baseUrl: string): string {
	const cleanBaseUrl = baseUrl.trim();
	let parsed: URL;

	try {
		parsed = new URL(cleanBaseUrl);
	} catch (error) {
		throw new AiProviderError('invalid_configuration', 'Local AI base URL is invalid', error);
	}

	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
		throw new AiProviderError('invalid_configuration', 'Local AI base URL must use HTTP or HTTPS');
	}
	if (!parsed.hostname) {
		throw new AiProviderError('invalid_configuration', 'Local AI base URL must contain a hostname');
	}
	if (parsed.search || parsed.hash) {
		throw new AiProviderError('invalid_configuration', 'Local AI base URL cannot contain a query or fragment');
	}

	parsed.pathname = parsed.pathname.replace(/\/+$/, '');
	return parsed.toString().replace(/\/$/, '');
}

export function isValidLocalAiBaseUrl(baseUrl: string): boolean {
	try {
		normalizeLocalAiBaseUrl(baseUrl);
		return true;
	} catch {
		return false;
	}
}

export function buildLocalAiApiUrl(baseUrl: string, apiPath: string): string {
	const normalizedBaseUrl = normalizeLocalAiBaseUrl(baseUrl);
	const normalizedPath = apiPath.replace(/^\/+/, '');
	return `${normalizedBaseUrl}/${normalizedPath}`;
}
