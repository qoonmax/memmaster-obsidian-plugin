import type { MemMasterPluginSettings } from '../settings/storage';
import type { AiProvider } from './ai-provider';
import { DeepSeekProvider } from './providers/deepseek-provider';
import { LocalAiProvider } from './providers/local-ai-provider';
import { OpenAiProvider } from './providers/openai-provider';

export function createAiProvider(settings: MemMasterPluginSettings): AiProvider {
	switch (settings.aiProvider) {
		case 'openai':
			return new OpenAiProvider({
				apiKey: settings.openaiApiKey,
				model: settings.openaiModel,
			});
		case 'deepseek':
			return new DeepSeekProvider({
				apiKey: settings.deepseekApiKey,
				model: settings.deepseekModel,
				thinkingEnabled: settings.deepseekThinkingEnabled,
			});
		case 'local':
			return new LocalAiProvider({
				baseUrl: settings.localAiBaseUrl,
				model: settings.localAiModel,
				apiKey: settings.localAiApiKey,
				timeoutSeconds: settings.localAiTimeoutSeconds,
			});
	}
}
