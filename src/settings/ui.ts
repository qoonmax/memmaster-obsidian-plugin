import {
	App,
	ButtonComponent,
	getAllTags,
	Modal,
	Notice,
	PluginSettingTab,
	requireApiVersion,
	Setting,
	setIcon,
	TFolder,
} from 'obsidian';
import MemMasterPlugin from '../main';
import { PLUGIN_EVENTS } from '../core/events';
import { isAiProviderConfigured } from '../core/test-generator';
import { createAiProvider } from '../ai/ai-provider-factory';
import { getLocalizedAiProviderError } from '../ai/ai-provider-errors';
import type { AiModel, AiProviderId } from '../ai/ai-provider-types';
import {
	MAX_LOCAL_AI_TIMEOUT_SECONDS,
	MIN_LOCAL_AI_TIMEOUT_SECONDS,
} from '../ai/local-ai-config';
import { SYSTEM_PROMPT } from '../ai/shared/test-prompts';
import { showPersistentErrorNotice } from '../error-notice';
import { confirmAction } from '../confirm-modal';
import { resetAllReviewProgress } from '../core/scheduler';
import {
	DEEPSEEK_MODEL_OPTIONS,
	DEFAULT_SETTINGS,
	normalizeLocalAiTimeoutSeconds,
	OPENAI_MODEL_OPTIONS,
} from './storage';
import type { MemMasterPluginSettings } from './storage';

const GITHUB_ISSUES_URL = 'https://github.com/qoonmax/memmaster-obsidian-plugin/issues';
type SettingsSection = 'general' | 'cards' | 'tests' | 'ai';

const SETTINGS_SECTIONS: SettingsSection[] = ['general', 'cards', 'tests', 'ai'];

interface DeclarativeControlBase {
	key: keyof MemMasterPluginSettings;
}

type DeclarativeSettingControl =
	| DeclarativeControlBase & { type: 'toggle' }
	| DeclarativeControlBase & { type: 'dropdown'; options: Record<string, string> }
	| DeclarativeControlBase & { type: 'text'; placeholder?: string }
	| DeclarativeControlBase & { type: 'textarea'; placeholder?: string; rows?: number }
	| DeclarativeControlBase & { type: 'folder'; placeholder?: string }
	| DeclarativeControlBase & {
		type: 'number';
		placeholder?: string;
		min?: number;
		max?: number;
		step?: number;
	};

interface DeclarativeSettingDefinitionBase {
	name: string;
	desc?: string | DocumentFragment;
	visible?: boolean | (() => boolean);
	searchable?: boolean | (() => boolean);
}

type DeclarativeSettingDefinition = DeclarativeSettingDefinitionBase & (
	| { control: DeclarativeSettingControl; render?: never; action?: never }
	| { render: (setting: Setting) => void; control?: never; action?: never }
	| { action: (el: HTMLElement, index: number) => void; control?: never; render?: never }
	| { control?: never; render?: never; action?: never }
);

interface DeclarativeSettingGroup {
	type: 'group';
	heading?: string;
	items: DeclarativeSettingDefinition[];
}

interface DeclarativeSettingPage {
	type: 'page';
	name: string;
	items: DeclarativeSettingItem[];
	status?: 'warning' | null | (() => 'warning' | null);
}

type DeclarativeSettingItem = DeclarativeSettingDefinition | DeclarativeSettingGroup | DeclarativeSettingPage;

class SystemPromptModal extends Modal {
	private readonly title: string;
	private readonly prompt: string;
	private readonly closeLabel: string;

	constructor(app: App, title: string, prompt: string, closeLabel: string) {
		super(app);
		this.title = title;
		this.prompt = prompt;
		this.closeLabel = closeLabel;
	}

	onOpen(): void {
		const { contentEl } = this;
		this.modalEl.addClass('mm-system-prompt-modal-shell');
		contentEl.empty();
		contentEl.addClass('mm-system-prompt-modal');

		contentEl.createEl('h2', {
			cls: 'mm-system-prompt-modal-title',
			text: this.title,
		});

		contentEl.createEl('textarea', {
			cls: 'mm-system-prompt-textarea',
			text: this.prompt,
			attr: {
				readonly: 'true',
				spellcheck: 'false',
			},
		});

		const actionsEl = contentEl.createDiv({ cls: 'mm-system-prompt-modal-actions' });
		actionsEl.createEl('button', {
			cls: 'mod-cta',
			text: this.closeLabel,
		}).addEventListener('click', () => this.close());
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

export default class MemMasterPluginSettingTab extends PluginSettingTab {
	plugin: MemMasterPlugin;
	private activeSection: SettingsSection = 'general';
	private localAiModels: AiModel[] = [];

	constructor(app: App, plugin: MemMasterPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	getSettingDefinitions(): DeclarativeSettingItem[] {
		const { i18n } = this.plugin;
		const tagOptions: Record<string, string> = {};
		const openAiModelOptions: Record<string, string> = {};
		const deepSeekModelOptions: Record<string, string> = {};

		this.getTagOptions().forEach((tagName) => {
			tagOptions[tagName] = `#${tagName}`;
		});
		new Set([this.plugin.settings.openaiModel, ...OPENAI_MODEL_OPTIONS]).forEach((model) => {
			openAiModelOptions[model] = model;
		});
		new Set([this.plugin.settings.deepseekModel, ...DEEPSEEK_MODEL_OPTIONS]).forEach((model) => {
			deepSeekModelOptions[model] = model;
		});
		const testsNeedProvider = (): boolean => this.plugin.settings.testsEnabled
			&& !isAiProviderConfigured(this.plugin);
		const usesProvider = (provider: AiProviderId): (() => boolean) =>
			() => this.plugin.settings.aiProvider === provider;

		return [
			{
				type: 'page',
				name: i18n.t('settings.tabs.general'),
				items: [
					{
						type: 'group',
						heading: i18n.t('settings.reviewListHeading'),
						items: [
							{
								name: i18n.t('settings.isBlurFlashcardText.name'),
								desc: i18n.t('settings.isBlurFlashcardText.desc'),
								control: { type: 'toggle', key: 'isBlurFlashcardText' },
							},
							{
								name: i18n.t('settings.openInPreviewMode.name'),
								desc: i18n.t('settings.openInPreviewMode.desc'),
								control: { type: 'toggle', key: 'openInPreviewMode' },
							},
						],
					},
					{
						name: i18n.t('settings.hotkeysHeading'),
						desc: i18n.t('settings.hotkeysDesc'),
					},
					{
						type: 'group',
						heading: i18n.t('settings.dataHeading'),
						items: [
							{
								name: i18n.t('settings.resetProgress.name'),
								desc: i18n.t('settings.resetProgress.desc'),
								render: (setting) => this.addResetProgressButton(setting),
							},
						],
					},
				],
			},
			{
				type: 'page',
				name: i18n.t('settings.tabs.cards'),
				items: [{
					type: 'group',
					heading: i18n.t('settings.flashcardSourceHeading'),
					items: [
						{
							name: i18n.t('settings.cardSource.name'),
							desc: i18n.t('settings.cardSource.desc'),
							control: {
								type: 'dropdown',
								key: 'sourceMode',
								options: {
									tag: i18n.t('settings.sourceMode.tag'),
									folder: i18n.t('settings.sourceMode.folder'),
								},
							},
						},
						{
							name: i18n.t('settings.tagName.name'),
							desc: i18n.t('settings.tagName.desc'),
							control: { type: 'dropdown', key: 'tagName', options: tagOptions },
							visible: () => this.plugin.settings.sourceMode === 'tag',
						},
						{
							name: i18n.t('settings.folderName.name'),
							desc: i18n.t('settings.folderName.desc'),
							control: {
								type: 'folder',
								key: 'folderName',
								placeholder: i18n.t('settings.folderName.placeholder'),
							},
							visible: () => this.plugin.settings.sourceMode === 'folder',
						},
					],
				}],
			},
			{
				type: 'page',
				name: i18n.t('settings.tabs.tests'),
				status: () => testsNeedProvider() ? 'warning' : null,
				items: [{
					type: 'group',
					heading: i18n.t('settings.testsHeading'),
					items: [
						{
							name: i18n.t('settings.testsEnabled.name'),
							desc: i18n.t('settings.testsEnabled.desc'),
							control: { type: 'toggle', key: 'testsEnabled' },
						},
						{
							name: i18n.t('settings.aiWarning.title'),
							desc: i18n.t('settings.aiWarning.desc', {
								provider: i18n.t(`settings.aiProvider.${this.plugin.settings.aiProvider}`),
							}),
							visible: testsNeedProvider,
							searchable: false,
						},
						{
							name: i18n.t('settings.autoGenerateTestsOnFirstReview.name'),
							desc: i18n.t('settings.autoGenerateTestsOnFirstReview.desc'),
							control: { type: 'toggle', key: 'autoGenerateTestsOnFirstReview' },
							visible: () => this.plugin.settings.testsEnabled,
						},
						{
							name: i18n.t('settings.testsFolderName.name'),
							desc: i18n.t('settings.testsFolderName.desc'),
							control: {
								type: 'folder',
								key: 'testsFolderName',
								placeholder: i18n.t('settings.testsFolderName.placeholder'),
							},
							visible: () => this.plugin.settings.testsEnabled,
						},
					],
				}],
			},
			{
				type: 'page',
				name: i18n.t('settings.tabs.ai'),
				status: () => isAiProviderConfigured(this.plugin) ? null : 'warning',
				items: [{
					type: 'group',
					heading: i18n.t('settings.aiHeading'),
					items: [
						{
							name: i18n.t('settings.aiProvider.name'),
							desc: i18n.t('settings.aiProvider.desc'),
							control: {
								type: 'dropdown',
								key: 'aiProvider',
								options: {
									openai: i18n.t('settings.aiProvider.openai'),
									deepseek: i18n.t('settings.aiProvider.deepseek'),
									local: i18n.t('settings.aiProvider.local'),
								},
							},
						},
						{
							name: i18n.t('settings.openaiApiKey.name'),
							desc: i18n.t('settings.openaiApiKey.desc'),
							control: {
								type: 'text',
								key: 'openaiApiKey',
								placeholder: i18n.t('settings.openaiApiKey.placeholder'),
							},
							visible: usesProvider('openai'),
						},
						{
							name: i18n.t('settings.openaiModel.name'),
							desc: i18n.t('settings.openaiModel.desc'),
							control: {
								type: 'dropdown',
								key: 'openaiModel',
								options: openAiModelOptions,
							},
							visible: usesProvider('openai'),
						},
						{
							name: i18n.t('settings.deepseekApiKey.name'),
							desc: i18n.t('settings.deepseekApiKey.desc'),
							control: {
								type: 'text',
								key: 'deepseekApiKey',
								placeholder: i18n.t('settings.deepseekApiKey.placeholder'),
							},
							visible: usesProvider('deepseek'),
						},
						{
							name: i18n.t('settings.deepseekModel.name'),
							desc: i18n.t('settings.deepseekModel.desc'),
							control: {
								type: 'dropdown',
								key: 'deepseekModel',
								options: deepSeekModelOptions,
							},
							visible: usesProvider('deepseek'),
						},
						{
							name: i18n.t('settings.deepseekThinkingEnabled.name'),
							desc: i18n.t('settings.deepseekThinkingEnabled.desc'),
							control: { type: 'toggle', key: 'deepseekThinkingEnabled' },
							visible: usesProvider('deepseek'),
						},
						{
							name: i18n.t('settings.localAiBaseUrl.name'),
							desc: i18n.t('settings.localAiBaseUrl.desc'),
							control: {
								type: 'text',
								key: 'localAiBaseUrl',
								placeholder: i18n.t('settings.localAiBaseUrl.placeholder'),
							},
							visible: usesProvider('local'),
						},
						{
							name: i18n.t('settings.localAiModel.name'),
							desc: i18n.t('settings.localAiModel.desc'),
							control: {
								type: 'text',
								key: 'localAiModel',
								placeholder: i18n.t('settings.localAiModel.placeholder'),
							},
							visible: usesProvider('local'),
						},
						{
							name: i18n.t('settings.localAiLoadModels.name'),
							desc: i18n.t('settings.localAiLoadModels.desc'),
							render: (setting) => this.addLoadLocalAiModelsButton(setting),
							visible: usesProvider('local'),
						},
						{
							name: i18n.t('settings.localAiLoadedModel.name'),
							desc: i18n.t('settings.localAiLoadedModel.desc', {
								count: this.localAiModels.length,
							}),
							render: (setting) => this.addLoadedLocalAiModelControl(setting),
							visible: () => this.plugin.settings.aiProvider === 'local'
								&& this.localAiModels.length > 0,
						},
						{
							name: i18n.t('settings.localAiApiKey.name'),
							desc: i18n.t('settings.localAiApiKey.desc'),
							render: (setting) => this.addLocalAiApiKeyControl(setting),
							visible: usesProvider('local'),
						},
						{
							name: i18n.t('settings.localAiTimeout.name'),
							desc: i18n.t('settings.localAiTimeout.desc', {
								min: MIN_LOCAL_AI_TIMEOUT_SECONDS,
								max: MAX_LOCAL_AI_TIMEOUT_SECONDS,
							}),
							control: {
								type: 'number',
								key: 'localAiTimeoutSeconds',
								min: MIN_LOCAL_AI_TIMEOUT_SECONDS,
								max: MAX_LOCAL_AI_TIMEOUT_SECONDS,
								step: 1,
							},
							visible: usesProvider('local'),
						},
						{
							name: i18n.t('settings.localAiTestConnection.name'),
							desc: i18n.t('settings.localAiTestConnection.desc'),
							render: (setting) => this.addTestLocalAiConnectionButton(setting),
							visible: usesProvider('local'),
						},
						{
							name: i18n.t('settings.testClientPrompt.name'),
							desc: i18n.t('settings.testClientPrompt.desc'),
							control: {
								type: 'textarea',
								key: 'testClientPrompt',
								placeholder: i18n.t('settings.testClientPrompt.placeholder'),
								rows: 5,
							},
						},
						{
							name: i18n.t('settings.testClientPrompt.systemPromptLink'),
							desc: i18n.t('settings.testClientPrompt.systemPromptLinkTitle'),
							action: () => this.openSystemPromptModal(),
						},
					],
				}],
			},
		];
	}

	getControlValue(key: string): unknown {
		return this.isPluginSettingKey(key) ? this.plugin.settings[key] : undefined;
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		if (!this.isPluginSettingKey(key) || !this.applyControlValue(key, value)) {
			return;
		}

		await this.plugin.saveSettings();

		if (
			key === 'isBlurFlashcardText'
			|| key === 'openInPreviewMode'
			|| key === 'sourceMode'
			|| key === 'tagName'
			|| key === 'folderName'
			|| key === 'testsEnabled'
			|| key === 'autoGenerateTestsOnFirstReview'
			|| key === 'testsFolderName'
			|| key === 'aiProvider'
		) {
			this.plugin.events.trigger(PLUGIN_EVENTS.SETTINGS_UPDATED);
		}

		if (key === 'sourceMode' || key === 'testsEnabled' || key === 'aiProvider') {
			this.updateDeclarativeSettings();
		}
	}

	private isPluginSettingKey(key: string): key is keyof MemMasterPluginSettings {
		return Object.getOwnPropertyDescriptor(this.plugin.settings, key) !== undefined;
	}

	private applyControlValue(key: keyof MemMasterPluginSettings, value: unknown): boolean {
		switch (key) {
			case 'sourceMode':
				if (value !== 'tag' && value !== 'folder') return false;
				this.plugin.settings.sourceMode = value;
				return true;
			case 'aiProvider':
				if (value !== 'openai' && value !== 'deepseek' && value !== 'local') return false;
				this.plugin.settings.aiProvider = value;
				return true;
			case 'isBlurFlashcardText':
			case 'openInPreviewMode':
			case 'testsEnabled':
			case 'autoGenerateTestsOnFirstReview':
			case 'deepseekThinkingEnabled': {
				if (typeof value !== 'boolean') return false;
				const settings = this.plugin.settings as unknown as Record<string, unknown>;
				settings[key] = value;
				return true;
			}
			case 'localAiTimeoutSeconds':
				if (typeof value !== 'number') return false;
				this.plugin.settings.localAiTimeoutSeconds = normalizeLocalAiTimeoutSeconds(value);
				return true;
			case 'tagName':
				if (typeof value !== 'string') return false;
				this.plugin.settings.tagName = this.normalizeTagName(value);
				return true;
			case 'folderName':
			case 'testsFolderName': {
				if (typeof value !== 'string') return false;
				const settings = this.plugin.settings as unknown as Record<string, unknown>;
				settings[key] = this.normalizeFolderPath(value);
				return true;
			}
			case 'openaiApiKey':
			case 'openaiModel':
			case 'deepseekApiKey':
			case 'deepseekModel':
			case 'localAiBaseUrl':
			case 'localAiModel':
			case 'localAiApiKey': {
				if (typeof value !== 'string') return false;
				const settings = this.plugin.settings as unknown as Record<string, unknown>;
				settings[key] = value.trim();
				return true;
			}
			case 'testClientPrompt':
				if (typeof value !== 'string') return false;
				this.plugin.settings.testClientPrompt = value;
				return true;
			case 'fsrsMigrationVersion':
				return false;
		}
	}

	private updateDeclarativeSettings(): void {
		const update = (this as unknown as { update?: () => void }).update;
		update?.call(this);
	}

	private openSystemPromptModal(): void {
		const { i18n } = this.plugin;
		new SystemPromptModal(
			this.app,
			i18n.t('settings.systemPromptModal.title'),
			SYSTEM_PROMPT,
			i18n.t('settings.systemPromptModal.close')
		).open();
	}

	private addLoadLocalAiModelsButton(setting: Setting): void {
		setting.addButton((button) => this.configureLoadLocalAiModelsButton(button));
	}

	private configureLoadLocalAiModelsButton(button: ButtonComponent): ButtonComponent {
		const { i18n } = this.plugin;
		return button
			.setButtonText(i18n.t('settings.localAiLoadModels.action'))
			.onClick(async () => {
				button.setDisabled(true);
				try {
					const provider = createAiProvider(this.plugin.settings);
					this.localAiModels = await provider.listModels();
					if (this.localAiModels.length === 0) {
						new Notice(i18n.t('settings.localAiLoadModels.empty'));
					} else {
						new Notice(i18n.t('settings.localAiLoadModels.success', {
							count: this.localAiModels.length,
						}));
					}
					this.refreshSettingsUi();
				} catch (error) {
					button.setDisabled(false);
					const message = getLocalizedAiProviderError(error, (key) => i18n.t(key));
					showPersistentErrorNotice(
						i18n.t('settings.localAiLoadModels.failed', { message }),
						i18n.t('notices.dismiss')
					);
				}
			});
	}

	private addTestLocalAiConnectionButton(setting: Setting): void {
		setting.addButton((button) => this.configureTestLocalAiConnectionButton(button));
	}

	private addLocalAiApiKeyControl(setting: Setting): void {
		const { i18n } = this.plugin;
		setting.addText((text) => {
			text.inputEl.type = 'password';
			return text
				.setPlaceholder(i18n.t('settings.localAiApiKey.placeholder'))
				.setValue(this.plugin.settings.localAiApiKey)
				.onChange(async (value) => {
					this.plugin.settings.localAiApiKey = value.trim();
					await this.plugin.saveSettings();
				});
		});
	}

	private addLoadedLocalAiModelControl(setting: Setting): void {
		const { i18n } = this.plugin;
		setting.addDropdown((dropdown) => {
			const currentModel = this.plugin.settings.localAiModel.trim();
			const availableModelIds = new Set(this.localAiModels.map((model) => model.id));

			dropdown.addOption('', i18n.t('settings.localAiLoadedModel.placeholder'));
			this.localAiModels.forEach((model) => {
				const label = model.name && model.name !== model.id
					? `${model.name} (${model.id})`
					: model.id;
				dropdown.addOption(model.id, label);
			});

			return dropdown
				.setValue(availableModelIds.has(currentModel) ? currentModel : '')
				.onChange(async (value) => {
					if (!value) {
						return;
					}
					this.plugin.settings.localAiModel = value;
					await this.plugin.saveSettings();
					this.refreshSettingsUi();
				});
		});
	}

	private configureTestLocalAiConnectionButton(button: ButtonComponent): ButtonComponent {
		const { i18n } = this.plugin;
		return button
			.setCta()
			.setButtonText(i18n.t('settings.localAiTestConnection.action'))
			.onClick(async () => {
				button.setDisabled(true);
				try {
					const result = await createAiProvider(this.plugin.settings).testConnection();
					if (result.ok) {
						new Notice(i18n.t('settings.localAiTestConnection.success', {
							latency: result.latencyMs ?? 0,
						}));
					} else {
						showPersistentErrorNotice(
							i18n.t('settings.localAiTestConnection.modelUnavailable'),
							i18n.t('notices.dismiss')
						);
					}
				} catch (error) {
					const message = getLocalizedAiProviderError(error, (key) => i18n.t(key));
					showPersistentErrorNotice(
						i18n.t('settings.localAiTestConnection.failed', { message }),
						i18n.t('notices.dismiss')
					);
				} finally {
					button.setDisabled(false);
				}
			});
	}

	private refreshSettingsUi(): void {
		const update = (this as unknown as { update?: () => void }).update;
		if (update) {
			update.call(this);
		} else {
			this.renderSettings();
		}
	}

	private getTagOptions(): string[] {
		const tags = new Set<string>();
		const currentTag = this.normalizeTagName(this.plugin.settings.tagName);

		tags.add('flashcard');

		if (currentTag) {
			tags.add(currentTag);
		}

		this.app.vault.getMarkdownFiles().forEach((file) => {
			const cache = this.app.metadataCache.getFileCache(file);
			const cacheTags = cache ? getAllTags(cache) : null;

			cacheTags?.forEach((tag) => {
				const normalizedTag = this.normalizeTagName(tag);

				if (normalizedTag) {
					tags.add(normalizedTag);
				}
			});
		});

		return Array.from(tags).sort((a, b) => a.localeCompare(b));
	}

	private getFolderOptions(currentFolderName = this.plugin.settings.folderName): string[] {
		const folders = new Set<string>();
		const currentFolder = this.normalizeFolderPath(currentFolderName);

		if (currentFolder) {
			folders.add(currentFolder);
		}

		this.app.vault.getAllLoadedFiles().forEach((file) => {
			if (file instanceof TFolder && !file.isRoot()) {
				folders.add(file.path);
			}
		});

		return Array.from(folders).sort((a, b) => a.localeCompare(b));
	}

	private normalizeTagName(tagName: string): string {
		return tagName.trim().replace(/^#+/, '');
	}

	private normalizeFolderPath(folderPath: string): string {
		return folderPath.trim().replace(/^\/+|\/+$/g, '');
	}

	private displaySupportFooter(containerEl: HTMLElement): void {
		const { i18n } = this.plugin;
		const footerEl = containerEl.createDiv({ cls: 'mm-settings-support-footer' });
		const iconEl = footerEl.createSpan({ cls: 'mm-settings-support-footer-icon' });
		setIcon(iconEl, 'github');

		const textEl = footerEl.createDiv({ cls: 'mm-settings-support-footer-text' });
		textEl.createEl('strong', { text: i18n.t('settings.support.title') });
		textEl.createSpan({ text: i18n.t('settings.support.desc') });
		textEl.createEl('a', {
			text: i18n.t('settings.support.linkLabel'),
			attr: {
				href: GITHUB_ISSUES_URL,
				target: '_blank',
				rel: 'noopener noreferrer',
			},
		});
	}

	display(): void {
		this.renderSettings();
	}

	private renderSettings(): void {
		const { containerEl } = this;
		containerEl.empty();
		containerEl.addClass('mm-settings-page');

		this.renderTabList(containerEl);

		let contentEl: HTMLDivElement | null = null;

		SETTINGS_SECTIONS.forEach((section) => {
			const panelEl = containerEl.createDiv({
				cls: 'mm-settings-content',
				attr: {
					id: `mm-settings-panel-${section}`,
					role: 'tabpanel',
					'aria-labelledby': `mm-settings-tab-${section}`,
				},
			});

			if (section === this.activeSection) {
				contentEl = panelEl;
			} else {
				panelEl.hidden = true;
			}
		});

		if (!contentEl) {
			return;
		}

		switch (this.activeSection) {
			case 'general':
				this.renderGeneralSettings(contentEl);
				break;
			case 'cards':
				this.renderCardSettings(contentEl);
				break;
			case 'tests':
				this.renderTestSettings(contentEl);
				break;
			case 'ai':
				this.renderAiSettings(contentEl);
				break;
		}

		this.displaySupportFooter(containerEl);
	}

	private renderTabList(containerEl: HTMLElement): void {
		const { i18n } = this.plugin;
		const tabListEl = containerEl.createDiv({
			cls: 'mm-settings-tabs',
			attr: {
				role: 'tablist',
				'aria-label': i18n.t('settings.tabs.ariaLabel'),
			},
		});

		SETTINGS_SECTIONS.forEach((section) => {
			const isActive = this.activeSection === section;
			const tabEl = tabListEl.createEl('button', {
				cls: `mm-settings-tab${isActive ? ' is-active' : ''}`,
				text: i18n.t(`settings.tabs.${section}`),
				attr: {
					id: `mm-settings-tab-${section}`,
					type: 'button',
					role: 'tab',
					'aria-selected': isActive ? 'true' : 'false',
					'aria-controls': `mm-settings-panel-${section}`,
					tabindex: isActive ? '0' : '-1',
				},
			});

			tabEl.addEventListener('click', () => this.activateSection(section, true));
			tabEl.addEventListener('keydown', (event) => this.handleTabKeydown(event, section));
		});
	}

	private handleTabKeydown(event: KeyboardEvent, section: SettingsSection): void {
		const currentIndex = SETTINGS_SECTIONS.indexOf(section);
		let nextIndex: number | null = null;

		switch (event.key) {
			case 'ArrowLeft':
				nextIndex = (currentIndex - 1 + SETTINGS_SECTIONS.length) % SETTINGS_SECTIONS.length;
				break;
			case 'ArrowRight':
				nextIndex = (currentIndex + 1) % SETTINGS_SECTIONS.length;
				break;
			case 'Home':
				nextIndex = 0;
				break;
			case 'End':
				nextIndex = SETTINGS_SECTIONS.length - 1;
				break;
			default:
				return;
		}

		event.preventDefault();
		this.activateSection(SETTINGS_SECTIONS[nextIndex], true);
	}

	private activateSection(section: SettingsSection, focusTab = false): void {
		if (this.activeSection !== section) {
			this.activeSection = section;
			this.renderSettings();
		}

		if (focusTab) {
			this.containerEl
				.querySelector<HTMLElement>(`#mm-settings-tab-${section}`)
				?.focus();
		}
	}

	private renderGeneralSettings(containerEl: HTMLElement): void {
		const { i18n } = this.plugin;

		new Setting(containerEl)
			.setName(i18n.t('settings.reviewListHeading'))
			.setHeading();

		new Setting(containerEl)
			.setName(i18n.t('settings.isBlurFlashcardText.name'))
			.setDesc(i18n.t('settings.isBlurFlashcardText.desc'))
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.isBlurFlashcardText)
					.onChange(async (value) => {
						this.plugin.settings.isBlurFlashcardText = value;
						await this.plugin.saveSettings();

						this.plugin.events.trigger(PLUGIN_EVENTS.SETTINGS_UPDATED);
					})
			);

		new Setting(containerEl)
			.setName(i18n.t('settings.openInPreviewMode.name'))
			.setDesc(i18n.t('settings.openInPreviewMode.desc'))
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.openInPreviewMode)
					.onChange(async (value) => {
						this.plugin.settings.openInPreviewMode = value;
						await this.plugin.saveSettings();

						this.plugin.events.trigger(PLUGIN_EVENTS.SETTINGS_UPDATED);
					})
			);

		new Setting(containerEl)
			.setName(i18n.t('settings.hotkeysHeading'))
			.setDesc(i18n.t('settings.hotkeysDesc'))
			.setHeading();

		new Setting(containerEl)
			.setName(i18n.t('settings.dataHeading'))
			.setHeading();

		const resetProgressSetting = new Setting(containerEl)
			.setName(i18n.t('settings.resetProgress.name'))
			.setDesc(i18n.t('settings.resetProgress.desc'));

		this.addResetProgressButton(resetProgressSetting);
	}

	private addResetProgressButton(setting: Setting): void {
		setting.settingEl.addClass('mm-settings-danger-setting');
		setting.addButton((button) => this.configureResetProgressButton(button));
	}

	private applyDestructiveStyle(button: ButtonComponent): void {
		// setDestructive() is only available since Obsidian 1.13.0, older versions get the same styling manually.
		if (requireApiVersion('1.13.0')) {
			button.setDestructive();
			return;
		}

		button.buttonEl.addClass('mod-warning');
	}

	private configureResetProgressButton(button: ButtonComponent): ButtonComponent {
		const { i18n } = this.plugin;

		this.applyDestructiveStyle(button);

		return button
			.setButtonText(i18n.t('settings.resetProgress.action'))
			.onClick(async () => {
				const confirmed = await confirmAction(this.app, {
					title: i18n.t('settings.resetProgress.confirmTitle'),
					message: i18n.t('settings.resetProgress.confirmMessage'),
					confirmText: i18n.t('settings.resetProgress.confirmAction'),
					cancelText: i18n.t('settings.resetProgress.cancel'),
				});

				if (!confirmed) {
					return;
				}

				button.setDisabled(true);
				button.setButtonText(i18n.t('settings.resetProgress.inProgress'));

				try {
					const resetCount = await resetAllReviewProgress(this.plugin);
					new Notice(resetCount > 0
						? i18n.t('settings.resetProgress.success', { count: resetCount })
						: i18n.t('settings.resetProgress.empty'));
				} catch (error) {
					const message = error instanceof Error ? error.message : String(error);
					showPersistentErrorNotice(
						i18n.t('settings.resetProgress.failed', { message }),
						i18n.t('notices.dismiss')
					);
				} finally {
					button.setDisabled(false);
					button.setButtonText(i18n.t('settings.resetProgress.action'));
				}
			});
	}

	private renderCardSettings(containerEl: HTMLElement): void {
		const { i18n } = this.plugin;

		new Setting(containerEl)
			.setName(i18n.t('settings.flashcardSourceHeading'))
			.setHeading();

		new Setting(containerEl)
			.setName(i18n.t('settings.cardSource.name'))
			.setDesc(i18n.t('settings.cardSource.desc'))
			.addDropdown((dropdown) =>
				dropdown
					.addOption('tag', i18n.t('settings.sourceMode.tag'))
					.addOption('folder', i18n.t('settings.sourceMode.folder'))
					.setValue(this.plugin.settings.sourceMode)
					.onChange(async (value: 'tag' | 'folder') => {
						this.plugin.settings.sourceMode = value;
						await this.plugin.saveSettings();
						this.renderSettings();

						this.plugin.events.trigger(PLUGIN_EVENTS.SETTINGS_UPDATED);
					})
			);

		if (this.plugin.settings.sourceMode === 'tag') {
			const tagOptions = this.getTagOptions();

			new Setting(containerEl)
				.setName(i18n.t('settings.tagName.name'))
				.setDesc(i18n.t('settings.tagName.desc'))
				.addDropdown((dropdown) => {
					tagOptions.forEach((tagName) => {
						dropdown.addOption(tagName, `#${tagName}`);
					});

					return dropdown
						.setValue(this.normalizeTagName(this.plugin.settings.tagName))
						.onChange(async (value) => {
							this.plugin.settings.tagName = value;
							await this.plugin.saveSettings();

							this.plugin.events.trigger(PLUGIN_EVENTS.SETTINGS_UPDATED);
						});
				});
		}

		if (this.plugin.settings.sourceMode === 'folder') {
			const folderOptions = this.getFolderOptions();

			new Setting(containerEl)
				.setName(i18n.t('settings.folderName.name'))
				.setDesc(i18n.t('settings.folderName.desc'))
				.addDropdown((dropdown) => {
					folderOptions.forEach((folderPath) => {
						dropdown.addOption(folderPath, folderPath);
					});

					return dropdown
						.setValue(this.normalizeFolderPath(this.plugin.settings.folderName))
						.onChange(async (value) => {
							this.plugin.settings.folderName = value;
							await this.plugin.saveSettings();

							this.plugin.events.trigger(PLUGIN_EVENTS.SETTINGS_UPDATED);
						});
				});
		}
	}

	private renderTestSettings(containerEl: HTMLElement): void {
		const { i18n } = this.plugin;

		new Setting(containerEl)
			.setName(i18n.t('settings.testsHeading'))
			.setHeading();

		new Setting(containerEl)
			.setName(i18n.t('settings.testsEnabled.name'))
			.setDesc(i18n.t('settings.testsEnabled.desc'))
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.testsEnabled)
					.onChange(async (value) => {
						this.plugin.settings.testsEnabled = value;
						await this.plugin.saveSettings();
						this.renderSettings();

						this.plugin.events.trigger(PLUGIN_EVENTS.SETTINGS_UPDATED);
					})
			);

		if (this.plugin.settings.testsEnabled) {
			if (!isAiProviderConfigured(this.plugin)) {
				this.renderMissingProviderWarning(containerEl);
			}

			const currentTestsFolder = this.normalizeFolderPath(this.plugin.settings.testsFolderName)
				|| DEFAULT_SETTINGS.testsFolderName;
			const testsFolderOptions = this.getFolderOptions(currentTestsFolder);

			new Setting(containerEl)
				.setName(i18n.t('settings.autoGenerateTestsOnFirstReview.name'))
				.setDesc(i18n.t('settings.autoGenerateTestsOnFirstReview.desc'))
				.addToggle((toggle) =>
					toggle
						.setValue(this.plugin.settings.autoGenerateTestsOnFirstReview)
						.onChange(async (value) => {
							this.plugin.settings.autoGenerateTestsOnFirstReview = value;
							await this.plugin.saveSettings();

							this.plugin.events.trigger(PLUGIN_EVENTS.SETTINGS_UPDATED);
						})
				);

			new Setting(containerEl)
				.setName(i18n.t('settings.testsFolderName.name'))
				.setDesc(i18n.t('settings.testsFolderName.desc'))
				.addDropdown((dropdown) => {
					testsFolderOptions.forEach((folderPath) => {
						dropdown.addOption(folderPath, folderPath);
					});

					return dropdown
						.setValue(currentTestsFolder)
						.onChange(async (value) => {
							this.plugin.settings.testsFolderName = value;
							await this.plugin.saveSettings();

							this.plugin.events.trigger(PLUGIN_EVENTS.SETTINGS_UPDATED);
						});
				});
		}
	}

	private renderMissingProviderWarning(containerEl: HTMLElement): void {
		const { i18n } = this.plugin;
		const providerName = i18n.t(`settings.aiProvider.${this.plugin.settings.aiProvider}`);
		const warningEl = containerEl.createDiv({
			cls: 'mm-settings-ai-warning',
			attr: { role: 'alert' },
		});
		const iconEl = warningEl.createSpan({ cls: 'mm-settings-ai-warning-icon' });
		setIcon(iconEl, 'triangle-alert');

		const bodyEl = warningEl.createDiv({ cls: 'mm-settings-ai-warning-body' });
		bodyEl.createEl('strong', { text: i18n.t('settings.aiWarning.title') });
		bodyEl.createEl('p', {
			text: i18n.t('settings.aiWarning.desc', { provider: providerName }),
		});
		bodyEl.createEl('button', {
			cls: 'mm-settings-ai-warning-action',
			text: i18n.t('settings.aiWarning.action'),
			attr: { type: 'button' },
		}).addEventListener('click', () => this.activateSection('ai', true));
	}

	private renderLocalAiSettings(containerEl: HTMLElement): void {
		const { i18n } = this.plugin;

		new Setting(containerEl)
			.setName(i18n.t('settings.localAiBaseUrl.name'))
			.setDesc(i18n.t('settings.localAiBaseUrl.desc'))
			.addText((text) => {
				text.inputEl.type = 'url';
				return text
					.setPlaceholder(i18n.t('settings.localAiBaseUrl.placeholder'))
					.setValue(this.plugin.settings.localAiBaseUrl)
					.onChange(async (value) => {
						this.plugin.settings.localAiBaseUrl = value.trim();
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName(i18n.t('settings.localAiModel.name'))
			.setDesc(i18n.t('settings.localAiModel.desc'))
			.addText((text) =>
				text
					.setPlaceholder(i18n.t('settings.localAiModel.placeholder'))
					.setValue(this.plugin.settings.localAiModel)
					.onChange(async (value) => {
						this.plugin.settings.localAiModel = value.trim();
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName(i18n.t('settings.localAiLoadModels.name'))
			.setDesc(i18n.t('settings.localAiLoadModels.desc'))
			.addButton((button) => this.configureLoadLocalAiModelsButton(button));

		if (this.localAiModels.length > 0) {
			const loadedModelSetting = new Setting(containerEl)
				.setName(i18n.t('settings.localAiLoadedModel.name'))
				.setDesc(i18n.t('settings.localAiLoadedModel.desc', {
					count: this.localAiModels.length,
				}));

			this.addLoadedLocalAiModelControl(loadedModelSetting);
		}

		new Setting(containerEl)
			.setName(i18n.t('settings.localAiApiKey.name'))
			.setDesc(i18n.t('settings.localAiApiKey.desc'))
			.addText((text) => {
				text.inputEl.type = 'password';
				return text
					.setPlaceholder(i18n.t('settings.localAiApiKey.placeholder'))
					.setValue(this.plugin.settings.localAiApiKey)
					.onChange(async (value) => {
						this.plugin.settings.localAiApiKey = value.trim();
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName(i18n.t('settings.localAiTimeout.name'))
			.setDesc(i18n.t('settings.localAiTimeout.desc', {
				min: MIN_LOCAL_AI_TIMEOUT_SECONDS,
				max: MAX_LOCAL_AI_TIMEOUT_SECONDS,
			}))
			.addText((text) => {
				text.inputEl.type = 'number';
				text.inputEl.min = MIN_LOCAL_AI_TIMEOUT_SECONDS.toString();
				text.inputEl.max = MAX_LOCAL_AI_TIMEOUT_SECONDS.toString();
				text.inputEl.step = '1';
				return text
					.setValue(this.plugin.settings.localAiTimeoutSeconds.toString())
					.onChange(async (value) => {
						const parsedValue = Number(value);
						if (!Number.isFinite(parsedValue)) {
							return;
						}
						this.plugin.settings.localAiTimeoutSeconds = normalizeLocalAiTimeoutSeconds(parsedValue);
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName(i18n.t('settings.localAiTestConnection.name'))
			.setDesc(i18n.t('settings.localAiTestConnection.desc'))
			.addButton((button) => this.configureTestLocalAiConnectionButton(button));
	}

	private renderAiSettings(containerEl: HTMLElement): void {
		const { i18n } = this.plugin;

		new Setting(containerEl)
			.setName(i18n.t('settings.aiHeading'))
			.setHeading();

		new Setting(containerEl)
			.setName(i18n.t('settings.aiProvider.name'))
			.setDesc(i18n.t('settings.aiProvider.desc'))
			.addDropdown((dropdown) =>
				dropdown
					.addOption('openai', i18n.t('settings.aiProvider.openai'))
					.addOption('deepseek', i18n.t('settings.aiProvider.deepseek'))
					.addOption('local', i18n.t('settings.aiProvider.local'))
					.setValue(this.plugin.settings.aiProvider)
					.onChange(async (value: AiProviderId) => {
						this.plugin.settings.aiProvider = value;
						await this.plugin.saveSettings();
						this.renderSettings();

						this.plugin.events.trigger(PLUGIN_EVENTS.SETTINGS_UPDATED);
					})
			);

		if (this.plugin.settings.aiProvider === 'openai') {
			new Setting(containerEl)
				.setName(i18n.t('settings.openaiApiKey.name'))
				.setDesc(i18n.t('settings.openaiApiKey.desc'))
				.addText((text) =>
					text
						.setPlaceholder(i18n.t('settings.openaiApiKey.placeholder'))
						.setValue(this.plugin.settings.openaiApiKey)
						.onChange(async (value) => {
							this.plugin.settings.openaiApiKey = value.trim();
							await this.plugin.saveSettings();
						})
				);

			new Setting(containerEl)
				.setName(i18n.t('settings.openaiModel.name'))
				.setDesc(i18n.t('settings.openaiModel.desc'))
				.addDropdown((dropdown) => {
					const options = new Set([this.plugin.settings.openaiModel, ...OPENAI_MODEL_OPTIONS]);
					options.forEach((model) => {
						dropdown.addOption(model, model);
					});

					return dropdown
						.setValue(this.plugin.settings.openaiModel)
						.onChange(async (value) => {
							this.plugin.settings.openaiModel = value;
							await this.plugin.saveSettings();
						});
				});
		} else if (this.plugin.settings.aiProvider === 'deepseek') {
			new Setting(containerEl)
				.setName(i18n.t('settings.deepseekApiKey.name'))
				.setDesc(i18n.t('settings.deepseekApiKey.desc'))
				.addText((text) =>
					text
						.setPlaceholder(i18n.t('settings.deepseekApiKey.placeholder'))
						.setValue(this.plugin.settings.deepseekApiKey)
						.onChange(async (value) => {
							this.plugin.settings.deepseekApiKey = value.trim();
							await this.plugin.saveSettings();
						})
				);

			new Setting(containerEl)
				.setName(i18n.t('settings.deepseekModel.name'))
				.setDesc(i18n.t('settings.deepseekModel.desc'))
				.addDropdown((dropdown) => {
					const options = new Set([this.plugin.settings.deepseekModel, ...DEEPSEEK_MODEL_OPTIONS]);
					options.forEach((model) => {
						dropdown.addOption(model, model);
					});

					return dropdown
						.setValue(this.plugin.settings.deepseekModel)
						.onChange(async (value) => {
							this.plugin.settings.deepseekModel = value;
							await this.plugin.saveSettings();
						});
				});

			new Setting(containerEl)
				.setName(i18n.t('settings.deepseekThinkingEnabled.name'))
				.setDesc(i18n.t('settings.deepseekThinkingEnabled.desc'))
				.addToggle((toggle) =>
					toggle
						.setValue(this.plugin.settings.deepseekThinkingEnabled)
						.onChange(async (value) => {
							this.plugin.settings.deepseekThinkingEnabled = value;
							await this.plugin.saveSettings();
						})
				);
		} else {
			this.renderLocalAiSettings(containerEl);
		}

		const clientPromptSetting = new Setting(containerEl)
			.setName(i18n.t('settings.testClientPrompt.name'))
			.setDesc(i18n.t('settings.testClientPrompt.desc'));

		clientPromptSetting.settingEl.addClass('mm-test-client-prompt-setting');

		const promptLinkEl = clientPromptSetting.infoEl.createEl('a', {
			cls: 'mm-system-prompt-link',
			text: i18n.t('settings.testClientPrompt.systemPromptLink'),
			attr: {
				href: '#',
				title: i18n.t('settings.testClientPrompt.systemPromptLinkTitle'),
			},
		});

		promptLinkEl.addEventListener('click', (event) => {
			event.preventDefault();
			this.openSystemPromptModal();
		});

		clientPromptSetting
			.addTextArea((text) => {
				text.inputEl.rows = 5;
				text.inputEl.addClass('mm-test-client-prompt-textarea');

				return text
					.setPlaceholder(i18n.t('settings.testClientPrompt.placeholder'))
					.setValue(this.plugin.settings.testClientPrompt)
					.onChange(async (value) => {
						this.plugin.settings.testClientPrompt = value;
						await this.plugin.saveSettings();
					});
			});
	}
}
