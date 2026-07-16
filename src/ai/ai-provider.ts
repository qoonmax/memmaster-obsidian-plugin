import type { MemMasterTestData } from '../core/tests';
import type {
	AiConnectionResult,
	AiModel,
	AiProviderCapabilities,
	AiProviderId,
	EditTestRequest,
	GenerateTestsRequest,
} from './ai-provider-types';

export interface AiProvider {
	readonly id: AiProviderId;
	readonly capabilities: AiProviderCapabilities;

	isConfigured(): boolean;

	generateTests(request: GenerateTestsRequest, signal?: AbortSignal): Promise<MemMasterTestData[]>;

	editTest(request: EditTestRequest, signal?: AbortSignal): Promise<MemMasterTestData[]>;

	listModels(signal?: AbortSignal): Promise<AiModel[]>;

	testConnection(signal?: AbortSignal): Promise<AiConnectionResult>;
}
