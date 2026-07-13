import {App, getAllTags, Modal, PluginSettingTab, Setting, setIcon, TFolder} from 'obsidian';
import MemMasterPlugin from '../main';
import { PLUGIN_EVENTS } from '../core/events';
import { hasProviderApiKey, SYSTEM_PROMPT } from '../core/test-generator';
import { DEEPSEEK_MODEL_OPTIONS, DEFAULT_SETTINGS, OPENAI_MODEL_OPTIONS } from './storage';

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
			if (!hasProviderApiKey(this.plugin)) {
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
					.setValue(this.plugin.settings.aiProvider)
					.onChange(async (value: 'openai' | 'deepseek') => {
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
		} else {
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
