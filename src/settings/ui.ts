import {App, getAllTags, Modal, Notice, PluginSettingTab, Setting, setIcon, TFolder} from 'obsidian';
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
import {
	DEEPSEEK_MODEL_OPTIONS,
	DEFAULT_SETTINGS,
	normalizeLocalAiTimeoutSeconds,
	OPENAI_MODEL_OPTIONS,
} from './storage';

const GITHUB_ISSUES_URL = 'https://github.com/qoonmax/memmaster-obsidian-plugin/issues';
type SettingsSection = 'general' | 'cards' | 'tests' | 'ai';

const SETTINGS_SECTIONS: SettingsSection[] = ['general', 'cards', 'tests', 'ai'];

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
		textEl.createEl('span', { text: i18n.t('settings.support.desc') });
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
			.addButton((button) => button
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
						this.renderSettings();
					} catch (error) {
						button.setDisabled(false);
						const message = getLocalizedAiProviderError(error, (key) => i18n.t(key));
						showPersistentErrorNotice(
							i18n.t('settings.localAiLoadModels.failed', { message }),
							i18n.t('notices.dismiss')
						);
					}
				}));

		if (this.localAiModels.length > 0) {
			new Setting(containerEl)
				.setName(i18n.t('settings.localAiLoadedModel.name'))
				.setDesc(i18n.t('settings.localAiLoadedModel.desc', {
					count: this.localAiModels.length,
				}))
				.addDropdown((dropdown) => {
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
							this.renderSettings();
						});
				});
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
			.addButton((button) => button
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
				}));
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
			new SystemPromptModal(
				this.app,
				i18n.t('settings.systemPromptModal.title'),
				SYSTEM_PROMPT,
				i18n.t('settings.systemPromptModal.close')
			).open();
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
