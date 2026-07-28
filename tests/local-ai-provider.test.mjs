import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { build } from 'esbuild';

globalThis.window ??= globalThis;

const compiled = await build({
	stdin: {
		contents: [
			"export { createAiProvider } from './src/ai/ai-provider-factory';",
			"export { DeepSeekProvider } from './src/ai/providers/deepseek-provider';",
			"export { LocalAiProvider } from './src/ai/providers/local-ai-provider';",
			"export { OpenAiProvider } from './src/ai/providers/openai-provider';",
			"export { buildLocalAiApiUrl, normalizeLocalAiBaseUrl } from './src/ai/shared/local-ai-url';",
			"export { createFlashcardFromSelection } from './src/core/selection-flashcard';",
			"export { buildTestContent, replaceTestDataInContent } from './src/core/tests';",
			"export { DEFAULT_SETTINGS } from './src/settings/storage';",
		].join('\n'),
		resolveDir: process.cwd(),
		sourcefile: 'ai-provider-test-entry.ts',
		loader: 'ts',
	},
	bundle: true,
	format: 'esm',
	platform: 'node',
	target: 'node18',
	write: false,
	plugins: [{
		name: 'obsidian-stub',
		setup(pluginBuild) {
			pluginBuild.onResolve({ filter: /^obsidian$/ }, () => ({
				path: 'obsidian',
				namespace: 'obsidian-stub',
			}));
			pluginBuild.onLoad({ filter: /.*/, namespace: 'obsidian-stub' }, () => ({
				contents: [
					"export class Plugin {}",
					"export class TFolder {}",
					"export function normalizePath(path) { return path.replace(/\\\\/g, '/').replace(/\\/{2,}/g, '/'); }",
					"export function requestUrl() { throw new Error('Unexpected default request executor call'); }",
				].join('\n'),
				loader: 'js',
			}));
		},
	}],
});

const moduleUrl = `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`;
const {
	DEFAULT_SETTINGS,
	DeepSeekProvider,
	LocalAiProvider,
	OpenAiProvider,
	buildLocalAiApiUrl,
	buildTestContent,
	createAiProvider,
	createFlashcardFromSelection,
	normalizeLocalAiBaseUrl,
	replaceTestDataInContent,
} = await import(moduleUrl);

const validTest = {
	question: 'Which answer is correct?',
	options: [
		{ id: 'A', text: 'First' },
		{ id: 'B', text: 'Second' },
		{ id: 'C', text: 'Third' },
		{ id: 'D', text: 'Fourth' },
	],
	correctOptionId: 'A',
	explanation: 'The first answer is correct.',
};

function response(status, json) {
	return {
		status,
		headers: {},
		json,
		text: JSON.stringify(json),
	};
}

function chatResponse(tests = [validTest]) {
	return response(200, {
		choices: [{ message: { content: JSON.stringify({ tests }) }, finish_reason: 'stop' }],
	});
}

function truncatedReasoningResponse() {
	return response(200, {
		choices: [{
			message: { content: '', reasoning_content: 'Reasoning used the complete output budget.' },
			finish_reason: 'length',
		}],
	});
}

function localProvider(executor, overrides = {}) {
	return new LocalAiProvider({
		baseUrl: 'http://192.168.1.10:11434/v1/',
		model: 'qwen3:8b',
		apiKey: '',
		timeoutSeconds: 120,
		...overrides,
	}, executor);
}

test('factory selects each provider and Local AI is ready without an API key', () => {
	assert.equal(createAiProvider({ ...DEFAULT_SETTINGS, aiProvider: 'openai' }).constructor.name, 'OpenAiProvider');
	assert.equal(createAiProvider({ ...DEFAULT_SETTINGS, aiProvider: 'deepseek' }).constructor.name, 'DeepSeekProvider');
	const provider = createAiProvider({
		...DEFAULT_SETTINGS,
		aiProvider: 'local',
		localAiModel: 'qwen3:8b',
		localAiApiKey: '',
	});
	assert.equal(provider.constructor.name, 'LocalAiProvider');
	assert.equal(provider.isConfigured(), true);
});

test('normalizes localhost, LAN, Docker, and DNS base URLs without double slashes', () => {
	const baseUrls = [
		'http://127.0.0.1:11434/v1/',
		'http://192.168.1.10:11434/v1',
		'http://10.0.0.25:1234/v1/',
		'http://172.20.0.5:8080/v1',
		'http://ollama:11434/v1/',
		'https://ai.home.local/v1',
	];

	for (const baseUrl of baseUrls) {
		assert.equal(normalizeLocalAiBaseUrl(baseUrl).endsWith('/'), false);
		assert.match(buildLocalAiApiUrl(baseUrl, '/chat/completions'), /\/v1\/chat\/completions$/);
		assert.equal(buildLocalAiApiUrl(baseUrl, '/chat/completions').includes('/v1//'), false);
	}
});

test('loads models without Authorization when the optional key is empty', async () => {
	let capturedRequest;
	const provider = localProvider(async (request) => {
		capturedRequest = request;
		return response(200, { data: [{ id: 'qwen3:8b' }, { id: 'llama3.2', name: 'Llama' }] });
	});

	assert.deepEqual(await provider.listModels(), [
		{ id: 'qwen3:8b' },
		{ id: 'llama3.2', name: 'Llama' },
	]);
	assert.equal(capturedRequest.headers.Authorization, undefined);
	assert.equal(capturedRequest.url, 'http://192.168.1.10:11434/v1/models');
});

test('adds Bearer authorization when a Local AI key is configured', async () => {
	let capturedRequest;
	const provider = localProvider(async (request) => {
		capturedRequest = request;
		return response(200, { data: [] });
	}, { apiKey: 'local-secret' });

	await provider.listModels();
	assert.equal(capturedRequest.headers.Authorization, 'Bearer local-secret');
});

test('retries once on the same local endpoint without response_format when explicitly unsupported', async () => {
	const requests = [];
	const provider = localProvider(async (request) => {
		requests.push(request);
		return requests.length === 1
			? response(400, { error: "'response_format.type' must be 'json_schema' or 'text'" })
			: chatResponse();
	});

	const tests = await provider.generateTests({
		cardName: 'Card',
		cardContent: 'First is correct.',
		clientPrompt: '',
		existingTestQuestions: [],
	});

	assert.deepEqual(tests, [validTest]);
	assert.equal(requests.length, 2);
	assert.equal(requests[0].url, requests[1].url);
	assert.equal(requests.every((request) => request.url === 'http://192.168.1.10:11434/v1/chat/completions'), true);
	assert.deepEqual(JSON.parse(requests[0].body).response_format, { type: 'json_object' });
	assert.equal('response_format' in JSON.parse(requests[1].body), false);
});

test('retries a truncated reasoning response with an extended output limit', async () => {
	const requests = [];
	const provider = localProvider(async (request) => {
		requests.push(request);
		if (requests.length === 1) {
			return response(400, { error: "'response_format.type' must be 'json_schema' or 'text'" });
		}
		return requests.length === 2 ? truncatedReasoningResponse() : chatResponse();
	});

	const tests = await provider.editTest({
		cardName: 'Card',
		cardContent: 'Medicine — медицина.',
		clientPrompt: '',
		currentTest: validTest,
		editInstruction: 'Replace & with @.',
	});

	assert.deepEqual(tests, [validTest]);
	assert.equal(requests.length, 3);
	assert.equal(requests.every((request) => request.url === requests[0].url), true);
	assert.equal(JSON.parse(requests[1].body).max_tokens, 4500);
	assert.equal('response_format' in JSON.parse(requests[1].body), false);
	assert.equal(JSON.parse(requests[2].body).max_tokens, 10000);
	assert.equal('response_format' in JSON.parse(requests[2].body), false);
});

test('reports a specific error when extended output is truncated again', async () => {
	const provider = localProvider(async () => truncatedReasoningResponse());

	await assert.rejects(
		provider.generateTests({
			cardName: 'Card',
			cardContent: 'Content',
			clientPrompt: '',
			existingTestQuestions: [],
		}),
		(error) => error.code === 'output_limit_exceeded'
	);
});

test('does not fall back to a cloud endpoint after a Local AI error', async () => {
	const urls = [];
	const provider = localProvider(async (request) => {
		urls.push(request.url);
		return response(500, { error: { message: 'local runtime failed' } });
	});

	await assert.rejects(
		provider.generateTests({
			cardName: 'Card',
			cardContent: 'Content',
			clientPrompt: '',
			existingTestQuestions: [],
		}),
		(error) => error.code === 'provider_error'
	);
	assert.deepEqual(urls, ['http://192.168.1.10:11434/v1/chat/completions']);
});

test('keeps the edit flow result as an array containing one revised test', async () => {
	let capturedBody;
	const provider = localProvider(async (request) => {
		capturedBody = JSON.parse(request.body);
		return chatResponse();
	});

	const tests = await provider.editTest({
		cardName: 'Card',
		cardContent: 'First is correct.',
		clientPrompt: '',
		currentTest: validTest,
		editInstruction: 'Make the options clearer.',
	});

	assert.deepEqual(tests, [validTest]);
	assert.match(capturedBody.messages[1].content, /test revision request/);
	assert.match(capturedBody.messages[1].content, /Make the options clearer\./);
});

test('testConnection falls back from unsupported models listing to local chat completions', async () => {
	const urls = [];
	const provider = localProvider(async (request) => {
		urls.push(request.url);
		return request.url.endsWith('/models')
			? response(404, { error: { message: 'Not found' } })
			: response(200, { choices: [{ message: { content: 'OK' } }] });
	});

	const result = await provider.testConnection();
	assert.equal(result.ok, true);
	assert.equal(result.selectedModelAvailable, true);
	assert.deepEqual(urls, [
		'http://192.168.1.10:11434/v1/models',
		'http://192.168.1.10:11434/v1/chat/completions',
	]);
});

test('keeps the OpenAI Responses API strict-schema payload', async () => {
	let capturedRequest;
	const provider = new OpenAiProvider({ apiKey: 'openai-secret', model: 'gpt-5-mini' }, async (request) => {
		capturedRequest = request;
		return response(200, { output_text: JSON.stringify({ tests: [] }) });
	});

	assert.deepEqual(await provider.generateTests({
		cardName: 'Card',
		cardContent: 'Content',
		clientPrompt: '',
		existingTestQuestions: [],
	}), []);
	const body = JSON.parse(capturedRequest.body);
	assert.equal(capturedRequest.url, 'https://api.openai.com/v1/responses');
	assert.equal(body.text.format.type, 'json_schema');
	assert.equal(body.text.format.strict, true);
	assert.equal(body.store, false);
});

test('keeps the DeepSeek Chat Completions thinking payload', async () => {
	let capturedRequest;
	const provider = new DeepSeekProvider({
		apiKey: 'deepseek-secret',
		model: 'deepseek-v4-flash',
		thinkingEnabled: true,
	}, async (request) => {
		capturedRequest = request;
		return chatResponse([]);
	});

	assert.deepEqual(await provider.generateTests({
		cardName: 'Card',
		cardContent: 'Content',
		clientPrompt: '',
		existingTestQuestions: [],
	}), []);
	const body = JSON.parse(capturedRequest.body);
	assert.equal(capturedRequest.url, 'https://api.deepseek.com/chat/completions');
	assert.deepEqual(body.response_format, { type: 'json_object' });
	assert.deepEqual(body.thinking, { type: 'enabled' });
	assert.equal(body.max_tokens, 10000);
});

test('writes the local provider only for new tests and preserves existing edit frontmatter', () => {
	const content = buildTestContent(validTest, { path: 'Cards/Source.md' }, 'local', new Date('2026-01-02T03:04:05Z'));
	assert.match(content, /memmaster-provider: local/);
	assert.match(content, /memmaster-fsrs-state: New/);

	const revisedTest = { ...validTest, question: 'What is the revised question?' };
	const revisedContent = replaceTestDataInContent(content, revisedTest);
	assert.match(revisedContent, /memmaster-provider: local/);
	assert.match(revisedContent, /memmaster-fsrs-state: New/);
	assert.match(revisedContent, /memmaster-next-review: 2026-01-02T03:04:05.000Z/);
	assert.match(revisedContent, /# What is the revised question\?/);
});

test('preserves meaningful indentation when creating a flashcard from a selection', async () => {
	let createdContent = '';
	const sourceFile = {
		basename: 'Source',
		parent: { path: '/' },
	};
	const plugin = {
		settings: {
			sourceMode: 'tag',
			tagName: 'flashcard',
		},
		i18n: {
			t: (key) => key,
		},
		events: {
			trigger: () => undefined,
		},
		app: {
			vault: {
				getAbstractFileByPath: (path) => path === 'Source.md' ? sourceFile : null,
				create: async (path, content) => {
					createdContent = content;
					return { basename: path.replace(/\.md$/, '') };
				},
			},
		},
	};

	await createFlashcardFromSelection(
		plugin,
		'\n    const first = 1;\n    const second = 2;\n',
		sourceFile
	);

	assert.equal(createdContent, '#flashcard\n\n    const first = 1;\n    const second = 2;');
});

test('works end-to-end with a mock OpenAI-compatible server on 127.0.0.1', async () => {
	const requestedPaths = [];
	const server = createServer((request, serverResponse) => {
		requestedPaths.push(request.url);
		serverResponse.setHeader('Content-Type', 'application/json');
		if (request.url === '/v1/models') {
			serverResponse.end(JSON.stringify({ data: [{ id: 'qwen3:8b' }] }));
			return;
		}
		serverResponse.end(JSON.stringify({
			choices: [{ message: { content: JSON.stringify({ tests: [validTest] }) } }],
		}));
	});

	await new Promise((resolve, reject) => {
		server.once('error', reject);
		server.listen(0, '127.0.0.1', resolve);
	});
	try {
		const address = server.address();
		assert.equal(typeof address, 'object');
		const executor = async (request) => {
			const fetchResponse = await fetch(request.url, {
				method: request.method,
				headers: request.headers,
				body: request.body,
			});
			const text = await fetchResponse.text();
			return {
				status: fetchResponse.status,
				headers: Object.fromEntries(fetchResponse.headers.entries()),
				json: JSON.parse(text),
				text,
			};
		};
		const provider = localProvider(executor, {
			baseUrl: `http://127.0.0.1:${address.port}/v1`,
		});

		assert.equal((await provider.listModels())[0].id, 'qwen3:8b');
		assert.deepEqual(await provider.generateTests({
			cardName: 'Card',
			cardContent: 'First is correct.',
			clientPrompt: '',
			existingTestQuestions: [],
		}), [validTest]);
		assert.deepEqual(requestedPaths, ['/v1/models', '/v1/chat/completions']);
	} finally {
		await new Promise((resolve) => server.close(resolve));
	}
});
