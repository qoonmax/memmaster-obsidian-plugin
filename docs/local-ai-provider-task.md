# Задача: Local AI и расширяемая архитектура AI-провайдеров

## Цель

Добавить в MemMaster провайдера `Local AI` и вынести существующую интеграцию с OpenAI и DeepSeek за общий расширяемый интерфейс.

Если пользователь выбирает `Local AI`, все AI-операции MemMaster должны выполняться только через настроенный Local AI endpoint. Это относится как к генерации тестов, так и к уже реализованному AI-редактированию тестов. Автоматический fallback на OpenAI, DeepSeek или любой другой endpoint запрещён.

Абстракция должна называться универсально — `AiProvider`, а не `TestAiProvider`: в будущем AI будет использоваться не только для работы с тестами.

## Актуальная ветка и существующий функционал

Задачу нужно выполнять на ветке `1.2.0` или её продолжении, содержащем коммит `fbfbede` (`feat: add AI-powered test editing`).

В проекте уже реализованы:

- ручная генерация тестов из карточки;
- автоматическая генерация тестов при первом повторении;
- AI-редактирование существующего теста из review-интерфейса;
- форма инструкции для AI-редактирования;
- состояния загрузки, ошибки и горячие клавиши редактора;
- отдельный revision prompt;
- нормализация и валидация JSON с тестами;
- замена вопроса и блока `memmaster-test` с сохранением frontmatter и FSRS-состояния;
- интеграции OpenAI и DeepSeek.

AI-редактирование тестов не нужно проектировать или реализовывать заново. В рамках задачи требуется лишь перевести его существующий запрос на новый слой провайдеров, сохранив текущее поведение.

Основные связанные файлы:

- `src/core/test-generator.ts`;
- `src/core/tests.ts`;
- `src/review-list/ui.ts`;
- `src/review-flashcard/ui.ts`;
- `src/settings/storage.ts`;
- `src/settings/ui.ts`;
- `src/i18n/en.json`;
- `src/i18n/ru.json`.

В рабочем дереве могут находиться пользовательские `.DS_Store`, `.e2e-plugin/` и `.obsidian-cache/`. Не удалять, не изменять, не очищать и не добавлять их в коммит.

## Требуемое поведение продукта

### Выбор провайдера

Добавить `Local AI` в список провайдеров на вкладке AI.

```ts
export type AiProviderId = 'openai' | 'deepseek' | 'local';
```

Выбранный провайдер должен единообразно использоваться для:

- ручной генерации тестов;
- автоматической генерации при первом повторении;
- существующего AI-редактирования тестов;
- получения списка моделей;
- проверки подключения;
- будущих AI-функций, работающих через этот слой.

Provider-specific условия не должны быть разбросаны по UI и feature-коду.

### Local AI на этом компьютере и в локальной сети

Local AI должен поддерживать серверы:

- на текущем компьютере;
- на другом компьютере в локальной сети;
- внутри Docker;
- за локальным DNS-именем;
- за локальным reverse proxy.

Примеры допустимых адресов:

```text
http://127.0.0.1:11434/v1
http://localhost:1234/v1
http://192.168.1.10:11434/v1
http://10.0.0.25:1234/v1
http://172.20.0.5:8080/v1
http://ollama.local:11434/v1
http://ollama:11434/v1
https://ai.home.local/v1
```

Нельзя ограничивать Local AI только loopback-адресами. Адреса `192.168.x.x`, `10.x.x.x` и `172.16.x.x`–`172.31.x.x` должны приниматься.

MemMaster не обязан определять, действительно ли пользовательский hostname находится в локальной сети. Нужно проверять только:

- URL корректно разбирается;
- используется `http` или `https`;
- присутствует hostname;
- base URL можно безопасно объединить с API path.

### Маршрутизация и отсутствие fallback

Если выбран `Local AI`:

- все AI-запросы отправляются на указанный Local AI base URL;
- клиенты OpenAI и DeepSeek не вызываются;
- облачные API-ключи не требуются;
- ошибка Local AI завершается понятной ошибкой операции;
- автоматическое переключение на другого провайдера запрещено.

Отдельный переключатель Privacy Mode не нужен: выбор `Local AI` уже определяет режим.

Не добавлять отдельные UI-разделы о том, какие данные отправляются и какие операции являются локальными. Это не входит в задачу.

## Архитектура провайдеров

### Общий интерфейс

Создать общий универсальный контракт `AiProvider`.

Рекомендуемая форма:

```ts
export interface AiProvider {
	readonly id: AiProviderId;
	readonly capabilities: AiProviderCapabilities;

	isConfigured(): boolean;

	generateTests(
		request: GenerateTestsRequest,
		signal?: AbortSignal
	): Promise<MemMasterTestData[]>;

	editTest(
		request: EditTestRequest,
		signal?: AbortSignal
	): Promise<MemMasterTestData[]>;

	listModels(signal?: AbortSignal): Promise<AiModel[]>;

	testConnection(signal?: AbortSignal): Promise<AiConnectionResult>;
}
```

Название интерфейса не должно быть привязано к тестам. Методы генерации и редактирования тестов являются текущими AI-возможностями; позже интерфейс или capability-слой можно расширить другими операциями.

`editTest()` возвращает тот же массив тестов, что и существующая генерация, поскольку текущий revision flow уже проверяет, что AI вернул ровно один исправленный тест. Не менять это поведение без необходимости.

`isConfigured()` обязателен: Local AI может работать без API-ключа, поэтому существующий `hasProviderApiKey()` больше не подходит как общий критерий доступности AI.

Рекомендуемые типы:

```ts
export interface AiProviderCapabilities {
	modelListing: boolean;
	structuredOutput: boolean;
	thinkingMode: boolean;
}

export interface AiModel {
	id: string;
	name?: string;
}

export interface AiConnectionResult {
	ok: boolean;
	message?: string;
	latencyMs?: number;
	selectedModelAvailable?: boolean;
}
```

Типы запросов должны содержать необходимые доменные данные — исходную карточку, существующие/текущий тесты, клиентский промпт и revision instruction. Не передавать внутрь провайдера весь `MemMasterPlugin`.

### Отдельная реализация для каждого провайдера

Создать отдельный класс и файл для каждого провайдера:

```text
src/ai/providers/openai-provider.ts
src/ai/providers/deepseek-provider.ts
src/ai/providers/local-ai-provider.ts
```

```ts
export class OpenAiProvider implements AiProvider {}
export class DeepSeekProvider implements AiProvider {}
export class LocalAiProvider implements AiProvider {}
```

Провайдер отвечает за:

- endpoint;
- headers и авторизацию;
- provider-specific формат запроса;
- извлечение текста из ответа;
- особенности structured output;
- provider-specific ошибки;
- получение моделей;
- проверку подключения.

Провайдер не отвечает за:

- Obsidian UI;
- `Notice` и локализованные сообщения;
- чтение или запись Vault;
- создание и изменение Markdown-файлов тестов;
- FSRS metadata;
- состояние review-интерфейса.

### Factory или registry

Создание выбранного провайдера должно происходить централизованно:

```ts
export function createAiProvider(
	settings: MemMasterPluginSettings
): AiProvider;
```

Только factory/registry может делать `switch` по `settings.aiProvider`. Удалить выбор OpenAI/DeepSeek из `test-generator.ts` и других feature-файлов.

Добавление нового провайдера в будущем должно требовать только:

1. новой реализации `AiProvider`;
2. его настроек и UI;
3. регистрации в factory/registry.

Не должно требоваться копирование или переписывание сценариев генерации и редактирования.

### Общая логика тестов

Оставить общими для всех провайдеров:

- `SYSTEM_PROMPT`;
- построение generation prompt;
- построение revision prompt;
- JSON schema;
- sanitization;
- parsing;
- validation;
- проверку дублей;
- сохранение Markdown.

Нельзя копировать полный prompt, schema, parser или правила валидации в каждый provider class. При необходимости вынести их в shared-модули.

Provider layer адаптирует конкретный AI API к общему доменному формату MemMaster, но не меняет учебную логику тестов.

### Рекомендуемая структура

```text
src/ai/
├── ai-provider.ts
├── ai-provider-types.ts
├── ai-provider-errors.ts
├── ai-provider-factory.ts
├── providers/
│   ├── openai-provider.ts
│   ├── deepseek-provider.ts
│   └── local-ai-provider.ts
└── shared/
    ├── test-prompts.ts
    ├── test-schema.ts
    └── test-response-parser.ts
```

Точная структура может отличаться, если сохраняются те же границы ответственности.

`src/core/test-generator.ts` может остаться application-level orchestration layer: собирать текущие generation/revision inputs, вызывать выбранный `AiProvider`, валидировать результат и использовать существующую persistence-логику.

## Протокол Local AI

### Совместимость

Первая версия должна поддерживать OpenAI-compatible локальные серверы, включая актуальные версии:

- Ollama;
- LM Studio;
- LocalAI;
- llama.cpp server;
- другие OpenAI-compatible endpoints.

Для генерации использовать Chat Completions:

```http
POST {baseUrl}/chat/completions
```

Для моделей, если поддерживается:

```http
GET {baseUrl}/models
```

Корректно нормализовать завершающие `/`. Не создавать URL вида `/v1//chat/completions`.

### Запрос Chat Completions

Использовать существующий system prompt и существующий generation/revision user prompt.

Пример запроса:

```json
{
  "model": "qwen3:8b",
  "messages": [
    {"role": "system", "content": "<existing MemMaster system prompt>"},
    {"role": "user", "content": "<existing generation or revision prompt>"}
  ],
  "response_format": {"type": "json_object"},
  "stream": false,
  "max_tokens": 4500
}
```

Если OpenAI-compatible сервер явно сообщает, что `response_format` не поддерживается, повторить запрос один раз без этого поля. Повтор выполняется на том же Local AI endpoint. Cloud fallback запрещён.

Поддержать стандартный ответ:

```json
{
  "choices": [
    {
      "message": {
        "content": "{\"tests\": []}"
      }
    }
  ]
}
```

Ответ обязательно проходит существующую нормализацию и валидацию до создания или изменения файлов.

### Авторизация

API-ключ Local AI необязателен.

- Если ключ пуст, не добавлять `Authorization`.
- Если ключ задан, использовать `Authorization: Bearer <key>`.
- Local AI считается настроенным без ключа, если заданы base URL и model.

### Получение моделей

`LocalAiProvider.listModels()` обращается к `{baseUrl}/models` и преобразует `data[].id` в `AiModel[]`.

Если сервер не поддерживает список моделей:

- ручной ввод модели остаётся доступным;
- провайдер всё равно можно использовать;
- сохранённое название модели не удаляется;
- ошибка загрузки моделей не должна объявлять всю конфигурацию нерабочей.

### Проверка подключения

`LocalAiProvider.testConnection()` проверяет настроенный endpoint и выбранную модель, не вызывая другие провайдеры.

Сначала можно использовать `/models`. Если model listing недоступен, но Chat Completions работает, подключение может считаться успешным.

Provider возвращает структурированный результат или типизированную ошибку. Он не показывает `Notice` самостоятельно.

## Настройки и хранение

Расширить `MemMasterPluginSettings`:

```ts
localAiBaseUrl: string;
localAiModel: string;
localAiApiKey: string;
localAiTimeoutSeconds: number;
```

Значения по умолчанию:

```ts
localAiBaseUrl: 'http://127.0.0.1:11434/v1';
localAiModel: '';
localAiApiKey: '';
localAiTimeoutSeconds: 120;
```

Требования:

- старые настройки загружаются без ошибок миграции;
- default provider остаётся `openai`;
- переключение провайдера не удаляет настройки остальных;
- Local AI API key не обязателен;
- для готовности Local AI требуются base URL и model;
- timeout должен быть конечным положительным числом, например в диапазоне 10–600 секунд.

## UI настроек

При выборе `Local AI` показать:

- Base URL;
- Model с возможностью ручного ввода;
- действие `Load models`;
- необязательный API key;
- request timeout;
- действие `Test connection`.

Нельзя ограничивать выбор модели hardcoded-списком: локальные модели динамические.

Существующий warning о ненастроенном AI должен проверять `isConfigured()` выбранного провайдера, а не наличие cloud API key. Для Local AI достаточно base URL и model.

Добавить английские и русские строки для новых настроек, действий и ошибок.

Рекомендуемые названия:

```text
Local AI
Base URL / Адрес сервера
Model / Модель
Load models / Загрузить модели
Test connection / Проверить подключение
API key (optional) / API-ключ (необязательно)
Request timeout / Таймаут запроса
Connection successful / Подключение установлено
```

## Ошибки

Предпочтительны типизированные provider errors вместо анализа строк через `includes()`.

```ts
export type AiProviderErrorCode =
	| 'invalid_configuration'
	| 'connection_failed'
	| 'request_timeout'
	| 'request_cancelled'
	| 'authentication_failed'
	| 'model_not_found'
	| 'context_length_exceeded'
	| 'unsupported_feature'
	| 'empty_response'
	| 'invalid_response'
	| 'provider_error';
```

Provider classes выбрасывают типизированные ошибки, а application/UI layer преобразует их в текущие локализованные уведомления.

Не логировать:

- API keys;
- полное тело запроса;
- содержимое исходной заметки;
- полный ответ модели.

## Существующее AI-редактирование: что требуется сохранить

Функция редактирования уже реализована. В рамках этой задачи нужно только:

- направить существующий revision prompt через `AiProvider.editTest()`;
- заменить API-key-only проверку на readiness выбранного провайдера;
- разрешить Local AI редактировать тест без API-ключа;
- сохранить требование ровно одного валидного исправленного теста;
- продолжить использовать `replaceTestDataInContent()`, сохраняя frontmatter и FSRS metadata;
- сохранить существующий edit UI, loading state, ошибки и keyboard behavior.

Не переделывать панель редактирования, prompt semantics, Markdown format или FSRS behavior.

## Обратная совместимость

Для пользователей OpenAI и DeepSeek наблюдаемое поведение не должно измениться.

Проверить:

- OpenAI продолжает использовать Responses API и strict schema;
- DeepSeek продолжает использовать Chat Completions и thinking setting;
- ручная генерация создаёт тот же Markdown format;
- автогенерация работает при первом review;
- AI-редактирование меняет только содержимое теста;
- существующие тесты продолжают читаться;
- у новых Local AI тестов записывается `memmaster-provider: local`;
- редактирование существующего теста не перезаписывает его frontmatter.

## Вне задачи

- переработка AI-редактирования тестов;
- новые AI-фичи поверх provider infrastructure;
- встроенный model runtime внутри MemMaster;
- автоматическая установка Ollama/LM Studio;
- автоматическое скачивание моделей;
- RAG, embeddings или vault-wide chat;
- cloud fallback из Local AI;
- отдельный Privacy Mode toggle;
- UI-описание отправляемых данных;
- запрет LAN-адресов;
- ограничение Local AI только `localhost`.

## Критерии приёмки

1. В AI provider selector доступен `Local AI`.
2. Local AI генерирует тесты через `127.0.0.1`.
3. Local AI генерирует тесты через LAN endpoint вроде `192.168.1.10`.
4. Local AI редактирует существующий тест через уже готовый edit flow.
5. Ручная и автоматическая генерация используют выбранного провайдера.
6. Local AI работает без API key, если сервер его не требует.
7. Опциональная Bearer-авторизация работает.
8. Модель можно ввести вручную.
9. Модели загружаются через `/models`, когда endpoint это поддерживает.
10. Отсутствие `/models` не блокирует ручную настройку.
11. `Test connection` показывает успешное подключение и понятные ошибки.
12. Ошибка Local AI никогда не вызывает OpenAI или DeepSeek.
13. OpenAI и DeepSeek остаются обратно совместимыми.
14. Каждый провайдер находится в отдельном классе/файле и реализует `AiProvider`.
15. В feature-коде больше нет дублирующей provider-selection request logic.
16. Абстракция называется универсально и не привязана названием к тестам.
17. Существующий AI edit UI и сохранение Markdown/FSRS работают без изменений.
18. Добавлены полные английские и русские переводы.
19. TypeScript build проходит.
20. ESLint проходит.

## Проверка

Минимально выполнить:

```bash
npm run build
npm run lint
```

Добавить сфокусированные тесты, если текущая инфраструктура проекта это позволяет:

- выбор реализации в provider factory;
- readiness Local AI без API key;
- нормализация base URL и API paths;
- отсутствие `Authorization` при пустом ключе;
- Bearer header при заданном ключе;
- парсинг `/models`;
- парсинг Chat Completions;
- retry без `response_format`;
- отсутствие cloud fallback;
- сохранение существующего формата результата AI-редактирования.

Провести ручную проверку или проверку с mock OpenAI-compatible server для `localhost` и LAN-style URL. Если реальная локальная модель недоступна, указать это в отчёте.

## Ожидаемый результат от исполнителя

В handoff указать:

- краткое описание созданной архитектуры;
- список изменённых файлов;
- подтверждение сохранения generation и AI-edit flows;
- результаты build и lint;
- выполненные автоматические и ручные проверки;
- обнаруженные ограничения совместимости локальных серверов.
