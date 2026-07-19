export const MIN_LOCAL_AI_TIMEOUT_SECONDS = 10;
export const MAX_LOCAL_AI_TIMEOUT_SECONDS = 600;

export function isValidLocalAiTimeout(timeoutSeconds: number): boolean {
	return Number.isFinite(timeoutSeconds)
		&& timeoutSeconds >= MIN_LOCAL_AI_TIMEOUT_SECONDS
		&& timeoutSeconds <= MAX_LOCAL_AI_TIMEOUT_SECONDS;
}
