import { Events, MarkdownView, Plugin, TFile, Notice, WorkspaceLeaf } from 'obsidian';
import { MemMasterPluginSettings } from './settings/storage';
import { loadSettings, saveSettings } from './settings/storage';
import MemMasterPluginSettingTab from './settings/ui';
import ReviewListView from './review-list/ui';
import { syncFlashcardButtons } from './review-flashcard/ui';
import { I18n } from './i18n/i18n';
import { clearAllMemMasterMetadata, resetLegacyReviewMetadataToFsrs, updateCardMetadata, makeFlashcard } from './core/scheduler';
import { isFileFlashcard } from './core/finder';
import { sleep } from './core/utils';
import { createFlashcardFromSelection } from './core/selection-flashcard';

const FSRS_MIGRATION_VERSION = '1.1.0';

export default class MemMasterPlugin extends Plugin {
	settings: MemMasterPluginSettings;
	private observer: MutationObserver;
	private reviewListReturnLeaf: WorkspaceLeaf | null = null;
	private reviewCardLeaf: WorkspaceLeaf | null = null;
	public events: Events;
	public i18n: I18n;

	async onload() {
		// Initialize i18n
		this.i18n = new I18n();

		// Create events manager
		this.events = new Events();

		// Load settings
		this.settings = await loadSettings(this);

		await this.migrateLegacyReviewMetadata();

		// Create MutationObserver
		this.observer = new MutationObserver((_mutations) => {
			const activeLeaf = this.app.workspace.getActiveViewOfType(MarkdownView);
			if (activeLeaf) {
				// Full sync with cleanup
				void syncFlashcardButtons(activeLeaf, this, {
					cleanupMisplaced: true,
					removeIfNoTag: true
				});
			}
		});

		// Handler for active leaf change
		this.registerEvent(
			this.app.workspace.on("active-leaf-change", async (leaf) => {
				if (leaf && leaf.view instanceof MarkdownView) {
					this.observer.disconnect();
					await sleep(100);

					// Full sync with cleanup
					await syncFlashcardButtons(leaf.view, this, {
						cleanupMisplaced: true,
						removeIfNoTag: true
					});

					const previewEl = leaf.view.previewMode?.containerEl;
					if (previewEl) {
						this.observer.observe(previewEl, {
							childList: true,
							subtree: true
						});
					}
				}
			})
		);

		// Add resize handler
		this.registerEvent(
			this.app.workspace.on("resize", async () => {
				const activeLeaf = this.app.workspace.getActiveViewOfType(MarkdownView);
				if (activeLeaf) {
					// Gentle sync - only add missing buttons
					await syncFlashcardButtons(activeLeaf, this, {
						delay: 100,
						cleanupMisplaced: false,
						removeIfNoTag: false
					});
				}
			})
		);

		// Handler for layout changes
		this.registerEvent(
			this.app.workspace.on("layout-change", async () => {
				const activeLeaf = this.app.workspace.getActiveViewOfType(MarkdownView);
				if (activeLeaf) {
					// Gentle sync - only add missing buttons
					await syncFlashcardButtons(activeLeaf, this, {
						delay: 100,
						cleanupMisplaced: false,
						removeIfNoTag: false
					});
				}
			})
		);

		// Rest of the code...
		this.addRibbonIcon('square-library', this.i18n.t('ribbonIcon.openReviewFlashcards'), () => {
			void this.activateReviewListView();
		});

		this.registerView(
			ReviewListView.VIEW_TYPE,
			(leaf) => new ReviewListView(leaf, this)
		);

		this.addCommand({
			id: 'open-review-list-view',
			name: this.i18n.t('commands.openReviewListView'),
			callback: () => {
				void this.activateReviewListView();
			},
		});

		// Add hotkey commands for marking cards
		this.addCommand({
			id: 'mark-card-again',
			name: this.i18n.t('commands.markAsAgain'),
			checkCallback: (checking: boolean) => {
				const activeFile = this.app.workspace.getActiveFile();
				if (activeFile) {
					if (!checking) {
						void this.markCardWithRating(activeFile, 'again');
					}
					return true;
				}
				return false;
			},
		});

		this.addCommand({
			id: 'mark-card-hard',
			name: this.i18n.t('commands.markAsHard'),
			checkCallback: (checking: boolean) => {
				const activeFile = this.app.workspace.getActiveFile();
				if (activeFile) {
					if (!checking) {
						void this.markCardWithRating(activeFile, 'hard');
					}
					return true;
				}
				return false;
			},
		});

		this.addCommand({
			id: 'mark-card-good',
			name: this.i18n.t('commands.markAsGood'),
			checkCallback: (checking: boolean) => {
				const activeFile = this.app.workspace.getActiveFile();
				if (activeFile) {
					if (!checking) {
						void this.markCardWithRating(activeFile, 'good');
					}
					return true;
				}
				return false;
			},
		});

		this.addCommand({
			id: 'mark-card-easy',
			name: this.i18n.t('commands.markAsEasy'),
			checkCallback: (checking: boolean) => {
				const activeFile = this.app.workspace.getActiveFile();
				if (activeFile) {
					if (!checking) {
						void this.markCardWithRating(activeFile, 'easy');
					}
					return true;
				}
				return false;
			},
		});

		this.addCommand({
			id: 'make-flashcard',
			name: this.i18n.t('commands.makeFlashcard'),
			checkCallback: (checking: boolean) => {
				const activeFile = this.app.workspace.getActiveFile();
				if (activeFile) {
					if (!checking) {
						void this.makeDocumentFlashcard(activeFile);
					}
					return true;
				}
				return false;
			},
		});

		this.addCommand({
			id: 'create-flashcard-from-selection',
			name: this.i18n.t('commands.createFlashcardFromSelection'),
			icon: 'square-library',
			editorCallback: (editor, context) => {
				void this.createSelectionFlashcard(editor.getSelection(), context.file);
			},
		});

		this.registerEvent(
			this.app.workspace.on('editor-menu', (menu, editor, context) => {
				const selection = editor.getSelection();
				if (!selection.trim()) {
					return;
				}

				menu.addItem((item) => item
					.setTitle(this.i18n.t('commands.createFlashcardFromSelection'))
					.setIcon('square-library')
					.onClick(() => {
						void this.createSelectionFlashcard(selection, context.file);
					}));
			})
		);

		this.addCommand({
			id: 'clear-metadata',
			name: this.i18n.t('commands.clearMemMasterMetadata'),
			checkCallback: (checking: boolean) => {
				const activeFile = this.app.workspace.getActiveFile();
				if (activeFile) {
					if (!checking) {
						void clearAllMemMasterMetadata(this, activeFile);
					}
					return true;
				}
				return false;
			},
		});

		this.addSettingTab(new MemMasterPluginSettingTab(this.app, this));
	}

	onunload() {
		// Disable observer
		this.observer.disconnect();
	}


	rememberReviewListLeaf(leaf: WorkspaceLeaf): void {
		this.reviewListReturnLeaf = leaf;
	}

	rememberReviewCardLeaf(leaf: WorkspaceLeaf): void {
		this.reviewCardLeaf = leaf;
	}

	private closeReviewCardLeaf(file: TFile): void {
		const leaf = this.reviewCardLeaf;
		if (!leaf) {
			return;
		}

		if (!this.app.workspace.getLeavesOfType('markdown').includes(leaf)) {
			this.reviewCardLeaf = null;
			return;
		}

		if (leaf.view instanceof MarkdownView && leaf.view.file?.path === file.path) {
			this.reviewCardLeaf = null;
			leaf.detach();
		}
	}

	async activateReviewListView(showCards = false): Promise<void> {
		const reviewListLeaves = this.app.workspace.getLeavesOfType(ReviewListView.VIEW_TYPE);
		const preferredLeaf = this.reviewListReturnLeaf && reviewListLeaves.includes(this.reviewListReturnLeaf)
			? this.reviewListReturnLeaf
			: reviewListLeaves[0];

		if (preferredLeaf) {
			this.reviewListReturnLeaf = preferredLeaf;
			if (showCards && preferredLeaf.view instanceof ReviewListView) {
				preferredLeaf.view.showCards();
			}
			await this.app.workspace.revealLeaf(preferredLeaf);
			return;
		}

		const leaf = this.app.workspace.getLeaf(true);

		await leaf.setViewState({
			type: ReviewListView.VIEW_TYPE,
			active: true,
		});

		this.reviewListReturnLeaf = leaf;
		await this.app.workspace.revealLeaf(leaf);
	}

	async loadSettings() {
		this.settings = await loadSettings(this);
	}

	async saveSettings() {
		await saveSettings(this, this.settings);
	}

	private async migrateLegacyReviewMetadata() {
		if (this.settings.fsrsMigrationVersion === FSRS_MIGRATION_VERSION) {
			return;
		}

		const resetCount = await resetLegacyReviewMetadataToFsrs(this);
		this.settings.fsrsMigrationVersion = FSRS_MIGRATION_VERSION;
		await this.saveSettings();

		if (resetCount > 0) {
			new Notice(this.i18n.t('notices.legacyStateReset', { count: resetCount.toString() }));
		}
	}

	async markCardWithRating(file: TFile, rating: 'again' | 'hard' | 'good' | 'easy'): Promise<void> {
		// Check if the file is a flashcard
		const isFlashcard = await isFileFlashcard(this, file);
		
		if (!isFlashcard) {
			new Notice(this.i18n.t('notices.notAFlashcard'));
			return;
		}

		// Update card metadata
		await updateCardMetadata(this, file, rating);
		this.closeReviewCardLeaf(file);
		await this.activateReviewListView(true);
	}

	private async makeDocumentFlashcard(file: TFile) {
		// Try to make the document a flashcard
		await makeFlashcard(this, file);
	}

	private async createSelectionFlashcard(selection: string, sourceFile: TFile | null): Promise<void> {
		try {
			const file = await createFlashcardFromSelection(this, selection, sourceFile);
			new Notice(this.i18n.t('notices.flashcardCreatedFromSelection', { name: file.basename }));
			await this.app.workspace.getLeaf(true).openFile(file);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			new Notice(this.i18n.t('notices.flashcardFromSelectionFailed', { message }));
		}
	}
}
