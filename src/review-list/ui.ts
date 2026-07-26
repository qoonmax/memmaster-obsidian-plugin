import {App, ItemView, WorkspaceLeaf, MarkdownView, Modal, Notice, setIcon, TFile} from 'obsidian';
import MemMasterPlugin from '../main';
import { getFlashcardsForReview } from '../core/finder';
import { PLUGIN_EVENTS } from '../core/events';
import { getTestsForReview, TestMetadata } from '../core/tests';
import { updateTestMetadata } from '../core/scheduler';
import { editTestWithAi, isAiProviderConfigured } from '../core/test-generator';
import { showPersistentErrorNotice } from '../error-notice';

type ReviewMode = 'cards' | 'tests';
type SortOrder = 'oldest-first' | 'newest-first';

function extractTagsFromContent(content: string): string[] {
	const tags: string[] = [];
	const lines = content.split('\n');

	for (const line of lines) {
		const trimmedLine = line.trim();
		if (/^#+\s/.test(trimmedLine) || !line.includes('#')) {
			continue;
		}

		const words = line.split(/\s+/);
		for (const word of words) {
			if (word.startsWith('#') && word.length > 1 && word[1] !== '#') {
				tags.push(word);
			}
		}
	}

	return tags;
}

export default class ReviewListView extends ItemView {
	static VIEW_TYPE = 'review-list-view';
	private plugin: MemMasterPlugin;
	private searchQuery = ''; // Add search state
	private sortOrder: SortOrder = 'oldest-first'; // Add sort order state
	private activeMode: ReviewMode = 'cards';
	private documentClickHandler: (() => void) | null = null; // Handler reference for cleanup
	private documentClickHandlerDocument: Document | null = null;
	private renderRequestId = 0;
	private reviewCardLeaf: WorkspaceLeaf | null = null;

	constructor(leaf: WorkspaceLeaf, plugin: MemMasterPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType() {
		return ReviewListView.VIEW_TYPE;
	}

	getDisplayText() {
		return this.plugin.i18n.t('reviewList.viewTitle');
	}

	showCards(): void {
		this.activeMode = 'cards';
	}

	// New method to render content
	async renderContent(): Promise<void> {
		const renderRequestId = ++this.renderRequestId;
		const container = this.contentEl;
		container.empty();

		const testsEnabled = this.plugin.settings.testsEnabled;
		const [reviewFlashcards, tests] = await Promise.all([
			getFlashcardsForReview(this.plugin),
			testsEnabled ? getTestsForReview(this.plugin) : Promise.resolve([]),
		]);

		if (renderRequestId !== this.renderRequestId) {
			return;
		}

		this.renderModeSwitch(container, {
			cards: reviewFlashcards.length,
			tests: tests.length,
		});

		if (this.activeMode === 'tests') {
			this.renderTestsContent(container, tests);
			return;
		}

		const sortedFlashcards = reviewFlashcards;

		// Add search box container
		const searchContainer = container.createDiv({
			cls: 'mm-search-container',
		});

		const searchWrapper = searchContainer.createDiv({
			cls: 'mm-search-wrapper',
		});

		// Add search icon
		const searchIcon = searchWrapper.createSpan({
			cls: 'mm-search-icon',
		});
		setIcon(searchIcon, 'search');

		const searchInput = searchWrapper.createEl('input', {
			type: 'text',
			cls: 'mm-search-input',
			placeholder: this.plugin.i18n.t('reviewList.searchPlaceholder'),
			value: this.searchQuery,
		});

		// Handle search input
		searchInput.addEventListener('input', (e) => {
			this.searchQuery = (e.target as HTMLInputElement).value.toLowerCase();
			this.filterCards();
		});

		// Add custom sort dropdown
		const sortWrapper = searchContainer.createDiv({
			cls: 'mm-sort-wrapper',
		});

		sortWrapper.createEl('label', {
			cls: 'mm-sort-label',
			text: this.plugin.i18n.t('reviewList.sortLabel'),
		});

		const customDropdown = sortWrapper.createDiv({
			cls: 'mm-custom-dropdown',
		});

		// Current selected option display
		const selectedDisplay = customDropdown.createDiv({
			cls: 'mm-dropdown-selected',
		});
		const sortOptions = this.getSortOptions();

		const selectedText = selectedDisplay.createSpan({
			cls: 'mm-dropdown-selected-text',
			text: sortOptions.find(option => option.value === this.sortOrder)?.text ?? sortOptions[0].text,
		});

		const dropdownArrow = selectedDisplay.createSpan({
			cls: 'mm-dropdown-arrow',
		});
		setIcon(dropdownArrow, 'chevron-down');

		// Dropdown options container
		const optionsContainer = customDropdown.createDiv({
			cls: 'mm-dropdown-options',
		});

		// Dynamic border element for open state
		const dropdownBorder = customDropdown.createDiv({
			cls: 'mm-dropdown-border',
		});

		// Create option elements
		sortOptions.forEach(option => {
			const optionEl = optionsContainer.createDiv({
				cls: `mm-dropdown-option ${this.sortOrder === option.value ? 'mm-dropdown-option-selected' : ''}`,
				attr: { 'data-value': option.value },
			});
			optionEl.setText(option.text);

			optionEl.addEventListener('click', (e) => {
				e.stopPropagation();
				this.sortOrder = option.value;
				selectedText.setText(option.text);
				
				// Update selected state
				optionsContainer.querySelectorAll('.mm-dropdown-option').forEach(opt => {
					opt.removeClass('mm-dropdown-option-selected');
				});
				optionEl.addClass('mm-dropdown-option-selected');
				
				// Close dropdown
				customDropdown.removeClass('mm-dropdown-open');
				
				this.sortCards();
			});
		});

		// Toggle dropdown on click
		selectedDisplay.addEventListener('click', (e) => {
			e.stopPropagation();
			const isOpening = !customDropdown.hasClass('mm-dropdown-open');
			customDropdown.toggleClass('mm-dropdown-open', isOpening);
			
			if (isOpening) {
				// Set options height for border calculation
				window.requestAnimationFrame(() => {
					const optionsHeight = optionsContainer.offsetHeight;
					dropdownBorder.style.setProperty('--dropdown-options-height', `${optionsHeight}px`);
				});
			}
		});

		// Close dropdown when clicking outside
		// Remove previous handler if exists to prevent memory leak
		if (this.documentClickHandler && this.documentClickHandlerDocument) {
			this.documentClickHandlerDocument.removeEventListener('click', this.documentClickHandler);
		}
		this.documentClickHandler = () => {
			customDropdown.removeClass('mm-dropdown-open');
		};
		this.documentClickHandlerDocument = this.contentEl.ownerDocument;
		this.documentClickHandlerDocument.addEventListener('click', this.documentClickHandler);

		// Add mouse move handler for interactive border effect on selected (closed state)
		selectedDisplay.addEventListener('mousemove', (e) => {
			if (!customDropdown.hasClass('mm-dropdown-open')) {
				const rect = selectedDisplay.getBoundingClientRect();
				const x = ((e.clientX - rect.left) / rect.width) * 100;
				const y = ((e.clientY - rect.top) / rect.height) * 100;
				selectedDisplay.style.setProperty('--mouse-x', `${x}%`);
				selectedDisplay.style.setProperty('--mouse-y', `${y}%`);
			}
		});

		// Add mouse move handler for entire dropdown (open state)
		customDropdown.addEventListener('mousemove', (e) => {
			if (customDropdown.hasClass('mm-dropdown-open')) {
				const selectedRect = selectedDisplay.getBoundingClientRect();
				const optionsRect = optionsContainer.getBoundingClientRect();
				
				// Calculate combined bounding box
				const top = selectedRect.top;
				const left = selectedRect.left;
				const right = selectedRect.right;
				const bottom = optionsRect.bottom;
				const width = right - left;
				const height = bottom - top;
				
				const x = ((e.clientX - left) / width) * 100;
				const y = ((e.clientY - top) / height) * 100;
				dropdownBorder.style.setProperty('--mouse-x', `${x}%`);
				dropdownBorder.style.setProperty('--mouse-y', `${y}%`);
			}
		});

		const grid = container.createDiv({
			cls: 'mm-card-grid',
		});

		// If there are no cards in the selected tab, show a message
		if (sortedFlashcards.length === 0) {
			const noFlashcardsMessage = container.createDiv({ cls: 'mm-no-flashcards' });
			noFlashcardsMessage.setText(this.plugin.i18n.t('reviewList.noFlashcards'));
			return;
		}

		// Add "no results" message (initially hidden)
		const noResultsMessage = container.createDiv({ 
			cls: 'mm-no-search-results mm-hidden'
		});
		noResultsMessage.setText(this.plugin.i18n.t('reviewList.noSearchResults'));

		// Create cards
		for (const metadata of sortedFlashcards) {
			const card = grid.createDiv({ cls: 'mm-card' });
			
			const blurClass = this.plugin.settings.isBlurFlashcardText ? 'mm-blur-enabled' : 'mm-blur-disabled';
			card.classList.add(blurClass);

			card.setAttribute('data-filename', metadata.file.basename.toLowerCase());
			card.setAttribute('data-content', metadata.content.toLowerCase());
			
			// Calculate and store days overdue for sorting
			let daysOverdue = 0;
			if (metadata.nextReview) {
				const reviewDate = new Date(metadata.nextReview);
				daysOverdue = Math.floor((new Date().getTime() - reviewDate.getTime()) / (1000 * 60 * 60 * 24));
			}
			card.setAttribute('data-overdue-days', daysOverdue.toString());

			// Add header - file name
			const headerContainer = card.createDiv({ cls: 'mm-card-header' });
			headerContainer.createEl('h4', { text: metadata.file.basename });

			if (metadata.nextReview) {
				headerContainer.createSpan({
					cls: 'mm-review-info',
					text: daysOverdue > 0 
						? this.plugin.i18n.t('reviewList.overdueByDays', { days: daysOverdue.toString() })
						: this.plugin.i18n.t('reviewList.dueToday')
				});
			}

			const extractedTagsList = extractTagsFromContent(metadata.content);
			
			// Store tags as data attribute for search
			card.setAttribute('data-tags', extractedTagsList.join(' ').toLowerCase());

			// Remove tags and YAML from content
			const contentWithoutTags = metadata.content
				.replace(/^---[\s\S]*?---/, '') // Remove YAML frontmatter
				.replace(/#[^\s#]+/g, '') // Remove all tags (# followed by non-whitespace, non-# characters)
				.replace(/\n+/g, ' ') // Replace multiple newlines with space
				.trim();

			const truncatedContent = contentWithoutTags.slice(0, 128);

			const contentEl = card.createDiv({ cls: 'mm-card-content' });
			
			// Create tags container
			const tagsContainer = contentEl.createDiv({ cls: 'mm-card-tags' });
			extractedTagsList.forEach(tag => {
				tagsContainer.createEl('p', { text: tag });
			});
			
			// Create text content
			contentEl.createEl('p', { cls: 'mm-card-text', text: truncatedContent });

			const button = card.createSpan({
				cls: 'mm-open-card-button',
			});
			setIcon(button, 'eye');

			card.addEventListener('click', () => {
				void this.openCardFile(metadata.file.path);
			});

			// Add mouse move handler for interactive border effect
			card.addEventListener('mousemove', (e) => {
				const rect = card.getBoundingClientRect();
				const x = ((e.clientX - rect.left) / rect.width) * 100;
				const y = ((e.clientY - rect.top) / rect.height) * 100;
				card.style.setProperty('--mouse-x', `${x}%`);
				card.style.setProperty('--mouse-y', `${y}%`);
			});
		}

		// Apply initial filter if there's a search query
		if (this.searchQuery) {
			this.filterCards();
		}

		// Apply initial sort based on current sort order
		this.sortCards();
	}

	private renderModeSwitch(container: HTMLElement, counts: Record<ReviewMode, number>): void {
		if (!this.plugin.settings.testsEnabled) {
			this.activeMode = 'cards';
			return;
		}

		const modeContainer = container.createDiv({
			cls: 'mm-mode-switch-container',
			attr: { role: 'tablist' },
		});

		this.createModeButton(
			modeContainer,
			'cards',
			this.plugin.i18n.t('reviewList.modes.cards'),
			'square-library',
			counts.cards,
			this.plugin.i18n.t('reviewList.dueCount', { count: counts.cards.toString() })
		);
		this.createModeButton(
			modeContainer,
			'tests',
			this.plugin.i18n.t('reviewList.modes.tests'),
			'list-checks',
			counts.tests,
			this.plugin.i18n.t('reviewList.testsDueCount', { count: counts.tests.toString() })
		);
	}

	private createModeButton(
		container: HTMLElement,
		mode: ReviewMode,
		text: string,
		icon: string,
		count?: number,
		countLabel?: string
	): void {
		const modeButton = container.createEl('button', {
			cls: `mm-mode-button ${this.activeMode === mode ? 'mm-mode-button-active' : ''}`,
			attr: {
				role: 'tab',
				'aria-selected': this.activeMode === mode ? 'true' : 'false',
			},
		});
		const iconEl = modeButton.createSpan({ cls: 'mm-tab-icon' });
		setIcon(iconEl, icon);
		modeButton.createSpan({ cls: 'mm-tab-text', text });
		if (count !== undefined) {
			const label = countLabel ?? count.toString();
			modeButton.createSpan({
				cls: 'mm-tab-count',
				text: count.toString(),
				attr: {
					'aria-label': label,
					title: label,
				},
			});
		}

		modeButton.addEventListener('click', () => {
			if (this.activeMode === mode) {
				return;
			}

			this.activeMode = mode;
			void this.renderContent();
		});
	}

	private renderTestsContent(container: HTMLElement, tests: TestMetadata[]): void {
		if (!this.plugin.settings.testsEnabled) {
			container.createDiv({ cls: 'mm-no-flashcards', text: this.plugin.i18n.t('reviewList.testsDisabled') });
			return;
		}

		if (tests.length === 0) {
			container.createDiv({ cls: 'mm-no-flashcards', text: this.plugin.i18n.t('reviewList.noTests') });
			return;
		}

		this.renderTestCard(container, tests[0]);
	}

	private renderTestCard(container: HTMLElement, metadata: TestMetadata): void {
		const testShell = container.createDiv({ cls: 'mm-test-review-shell' });
		const testCard = testShell.createDiv({ cls: 'mm-test-card' });
		const testHeader = testCard.createDiv({ cls: 'mm-test-header' });
		testHeader.createEl('h3', { text: metadata.test.question });

		if (metadata.sourcePath) {
			const sourceLink = testHeader.createEl('a', {
				cls: 'mm-test-source',
				text: this.plugin.i18n.t('reviewList.testSource', { name: this.getFileNameFromPath(metadata.sourcePath) }),
				attr: {
					href: metadata.sourcePath,
					'data-href': metadata.sourcePath,
					title: metadata.sourcePath,
				},
			});
			sourceLink.addEventListener('click', (event) => {
				event.preventDefault();
				void this.openCardFile(metadata.sourcePath);
			});
		}

		const optionsContainer = testCard.createDiv({ cls: 'mm-test-options' });
		const feedback = testCard.createDiv({ cls: 'mm-test-feedback mm-hidden' });
		const feedbackTitle = feedback.createEl('strong');
		const feedbackExplanation = feedback.createEl('p');
		const nextButton = testCard.createEl('button', {
			cls: 'mm-test-next-button mm-hidden',
			attr: { type: 'button' },
		});
		nextButton.createSpan({
			cls: 'mm-test-next-label',
			text: this.plugin.i18n.t('reviewList.showNextTest'),
		});
		nextButton.createSpan({ cls: 'mm-test-next-arrow', text: '→', attr: { 'aria-hidden': 'true' } });
		nextButton.addEventListener('click', () => {
			void this.renderContent();
		});

		const actions = testCard.createDiv({ cls: 'mm-test-actions' });
		const editorId = `mm-test-edit-${this.renderRequestId}`;
		const editorInputId = `${editorId}-input`;
		const missingProviderHintId = `${editorId}-missing-provider`;
		const canUseAi = isAiProviderConfigured(this.plugin);
		const editActionLabel = this.plugin.i18n.t('reviewList.editTestWithAi');
		const missingProviderHint = this.plugin.i18n.t('reviewList.editTestProviderNotConfigured');
		const editAction = actions.createEl('button', {
			cls: `mm-test-edit-link${canUseAi ? '' : ' is-disabled'}`,
			text: editActionLabel,
			attr: {
				type: 'button',
				'aria-expanded': 'false',
				'aria-controls': editorId,
				'aria-disabled': canUseAi ? 'false' : 'true',
				...(canUseAi ? {} : {
					'aria-describedby': missingProviderHintId,
					'data-tooltip': missingProviderHint,
				}),
			},
		});
		if (!canUseAi) {
			actions.createSpan({
				cls: 'mm-screen-reader-only',
				text: missingProviderHint,
				attr: { id: missingProviderHintId },
			});
		}
		const deleteAction = actions.createEl('a', {
			cls: 'mm-test-delete-link',
			text: this.plugin.i18n.t('reviewList.deleteTest'),
			attr: {
				href: '#',
			},
		});
		deleteAction.addEventListener('click', (event) => {
			event.preventDefault();
			if (deleteAction.classList.contains('is-disabled')) {
				return;
			}

			void this.deleteTest(metadata, deleteAction);
		});

		const editor = testCard.createDiv({ cls: 'mm-test-edit-panel mm-hidden' });
		editor.id = editorId;
		editor.createEl('label', {
			cls: 'mm-test-edit-label',
			text: this.plugin.i18n.t('reviewList.editTestPromptLabel'),
			attr: { for: editorInputId },
		});
		const editorDescription = editor.createEl('p', {
			cls: 'mm-test-edit-description',
			text: this.plugin.i18n.t('reviewList.editTestPromptDescription'),
		});
		const editInput = editor.createEl('textarea', {
			cls: 'mm-test-edit-textarea',
			attr: {
				id: editorInputId,
				placeholder: this.plugin.i18n.t('reviewList.editTestPromptPlaceholder'),
				rows: '5',
				'aria-describedby': `${editorId}-description`,
			},
		});
		editorDescription.id = `${editorId}-description`;
		const editorFooter = editor.createDiv({ cls: 'mm-test-edit-footer' });
		editorFooter.createSpan({
			cls: 'mm-test-edit-shortcut',
			text: this.plugin.i18n.t('reviewList.editTestShortcut'),
		});
		const editorButtons = editorFooter.createDiv({ cls: 'mm-test-edit-buttons' });
		const cancelEditButton = editorButtons.createEl('button', {
			text: this.plugin.i18n.t('reviewList.cancelEditTest'),
			attr: { type: 'button' },
		});
		const submitEditButton = editorButtons.createEl('button', {
			cls: 'mod-cta mm-test-edit-submit',
			text: this.plugin.i18n.t('reviewList.submitEditTest'),
			attr: { type: 'button' },
		});
		submitEditButton.disabled = true;
		let isEditing = false;
		let hasAnswered = false;
		let reviewUpdatePromise: Promise<void> | null = null;

		const closeEditor = (): void => {
			editor.addClass('mm-hidden');
			editAction.setAttribute('aria-expanded', 'false');
		};
		const setSubmitting = (isSubmitting: boolean): void => {
			isEditing = isSubmitting;
			editor.toggleClass('is-loading', isSubmitting);
			editor.setAttribute('aria-busy', isSubmitting ? 'true' : 'false');
			editInput.disabled = isSubmitting;
			cancelEditButton.disabled = isSubmitting;
			submitEditButton.disabled = isSubmitting || !editInput.value.trim();
			nextButton.disabled = isSubmitting;
			optionsContainer.querySelectorAll<HTMLButtonElement>('.mm-test-option-button').forEach((button) => {
				button.disabled = isSubmitting || hasAnswered;
			});
			editAction.toggleClass('is-disabled', isSubmitting || !canUseAi);
			editAction.setAttribute('aria-disabled', isSubmitting || !canUseAi ? 'true' : 'false');
			deleteAction.toggleClass('is-disabled', isSubmitting);
			deleteAction.setAttribute('aria-disabled', isSubmitting ? 'true' : 'false');

			submitEditButton.empty();
			if (isSubmitting) {
				const spinner = submitEditButton.createSpan({ cls: 'mm-test-edit-spinner' });
				setIcon(spinner, 'loader-circle');
				submitEditButton.createSpan({ text: this.plugin.i18n.t('reviewList.editingTest') });
			} else {
				submitEditButton.setText(this.plugin.i18n.t('reviewList.submitEditTest'));
			}
		};
		const submitEdit = async (): Promise<void> => {
			const instruction = editInput.value.trim();
			if (!instruction || isEditing) {
				return;
			}

			setSubmitting(true);
			try {
				await reviewUpdatePromise;
				await editTestWithAi(this.plugin, metadata.file, metadata.sourcePath, metadata.test, instruction);
				new Notice(this.plugin.i18n.t('notices.testEdited'));
				this.plugin.events.trigger(PLUGIN_EVENTS.TEST_UPDATED);
				await this.renderContent();
			} catch (error) {
				setSubmitting(false);
				editInput.focus();
				const message = error instanceof Error ? error.message : String(error);
				const localizedMessage = this.plugin.i18n.t('notices.testEditFailed', { message });
				showPersistentErrorNotice(localizedMessage, this.plugin.i18n.t('notices.dismiss'), {
					text: this.plugin.i18n.t('notices.testEditTarget', { name: metadata.file.basename }),
					href: metadata.file.path,
					onClick: () => this.app.workspace.openLinkText(metadata.file.path, '/', false),
				});
			}
		};

		editAction.addEventListener('click', () => {
			if (!canUseAi || isEditing) {
				return;
			}

			const isOpening = editor.hasClass('mm-hidden');
			if (isOpening) {
				editor.removeClass('mm-hidden');
				editAction.setAttribute('aria-expanded', 'true');
				editInput.focus();
			} else {
				closeEditor();
			}
		});
		cancelEditButton.addEventListener('click', closeEditor);
		submitEditButton.addEventListener('click', () => void submitEdit());
		editInput.addEventListener('input', () => {
			submitEditButton.disabled = !editInput.value.trim();
		});
		editInput.addEventListener('keydown', (event) => {
			if (event.key === 'Escape') {
				closeEditor();
				editAction.focus();
				return;
			}

			if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
				event.preventDefault();
				void submitEdit();
			}
		});

		metadata.test.options.forEach((option) => {
			const optionButton = optionsContainer.createEl('button', {
				cls: 'mm-test-option-button',
				attr: {
					type: 'button',
				},
			});
			optionButton.createSpan({ cls: 'mm-test-option-id', text: option.id });
			optionButton.createSpan({ cls: 'mm-test-option-text', text: option.text });

			optionButton.addEventListener('click', () => {
				const selectedId = option.id;
				const isCorrect = selectedId === metadata.test.correctOptionId;
				hasAnswered = true;

				optionsContainer.querySelectorAll<HTMLButtonElement>('.mm-test-option-button').forEach((button) => {
					button.disabled = true;
					const buttonId = button.querySelector('.mm-test-option-id')?.textContent ?? '';

					if (buttonId === metadata.test.correctOptionId) {
						button.addClass('mm-test-option-correct');
					} else if (buttonId === selectedId) {
						button.addClass('mm-test-option-wrong');
					}
				});

				feedback.removeClass('mm-hidden');
				feedback.addClass(isCorrect ? 'mm-test-feedback-correct' : 'mm-test-feedback-wrong');
				feedbackTitle.setText(
					isCorrect
						? this.plugin.i18n.t('reviewList.testAnsweredCorrect')
						: this.plugin.i18n.t('reviewList.testAnsweredWrong')
				);
				feedbackExplanation.setText(
					metadata.test.explanation
						? `${this.plugin.i18n.t('reviewList.testExplanation')}: ${metadata.test.explanation}`
						: this.plugin.i18n.t('reviewList.chooseAnswer')
				);
				nextButton.removeClass('mm-hidden');

				reviewUpdatePromise = updateTestMetadata(this.plugin, metadata.file, isCorrect ? 'good' : 'again');
				});
			});

		testCard.addEventListener('mousemove', (e) => {
			const rect = testCard.getBoundingClientRect();
			const x = ((e.clientX - rect.left) / rect.width) * 100;
			const y = ((e.clientY - rect.top) / rect.height) * 100;
			testCard.style.setProperty('--mouse-x', `${x}%`);
			testCard.style.setProperty('--mouse-y', `${y}%`);
		});
	}

	private async deleteTest(metadata: TestMetadata, deleteAction: HTMLAnchorElement): Promise<void> {
		const testName = this.getFileNameFromPath(metadata.file.path);
		const shouldDelete = await new DeleteTestConfirmModal(
			this.app,
			this.plugin.i18n.t('reviewList.deleteTestConfirmTitle'),
			this.plugin.i18n.t('reviewList.deleteTestConfirm', { name: testName }),
			this.plugin.i18n.t('reviewList.deleteTest'),
			this.plugin.i18n.t('reviewList.cancelDeleteTest')
		).openAndGetResult();

		if (!shouldDelete) {
			return;
		}

		deleteAction.addClass('is-disabled');
		deleteAction.setAttribute('aria-disabled', 'true');
		deleteAction.setText(this.plugin.i18n.t('reviewList.deletingTest'));

		try {
			await this.plugin.app.fileManager.trashFile(metadata.file);
			new Notice(this.plugin.i18n.t('notices.testDeleted'));
			this.plugin.events.trigger(PLUGIN_EVENTS.TEST_UPDATED);
			await this.renderContent();
		} catch (error) {
			deleteAction.removeClass('is-disabled');
			deleteAction.removeAttribute('aria-disabled');
			deleteAction.setText(this.plugin.i18n.t('reviewList.deleteTest'));
			const message = error instanceof Error ? error.message : String(error);
			showPersistentErrorNotice(
				this.plugin.i18n.t('notices.testDeleteFailed', { message }),
				this.plugin.i18n.t('notices.dismiss')
			);
		}
	}

	private getFileNameFromPath(path: string): string {
		const normalizedPath = path.replace(/\\/g, '/');
		return normalizedPath.split('/').pop()?.replace(/\.md$/i, '') ?? path;
	}

	private getSortOptions(): Array<{ value: SortOrder; text: string }> {
		return [
			{ value: 'oldest-first', text: this.plugin.i18n.t('reviewList.sortOldestFirst') },
			{ value: 'newest-first', text: this.plugin.i18n.t('reviewList.sortNewestFirst') },
		];
	}

	// New method to filter cards based on search query
	private filterCards(): void {
		const cards = this.contentEl.querySelectorAll('.mm-card');
		const noResultsMessage = this.contentEl.querySelector('.mm-no-search-results');
		const query = this.searchQuery;
		let hasVisibleCards = false;

		cards.forEach((card) => {
			const filename = card.getAttribute('data-filename') || '';
			const content = card.getAttribute('data-content') || '';
			const tags = card.getAttribute('data-tags') || '';

			const matches = filename.includes(query) ||
				content.includes(query) ||
				tags.includes(query);

			if (matches) {
				card.removeClass('mm-hidden');
				hasVisibleCards = true;
			} else {
				card.addClass('mm-hidden');
			}
		});

		// Show/hide "no results" message
		if (noResultsMessage) {
			if (!hasVisibleCards && query.length > 0) {
				noResultsMessage.removeClass('mm-hidden');
			} else {
				noResultsMessage.addClass('mm-hidden');
			}
		}
	}

	// Method to sort cards based on sort order
	private sortCards() {
		const grid = this.contentEl.querySelector('.mm-card-grid');
		if (!grid) return;

		const cards = Array.from(grid.querySelectorAll('.mm-card'));
		
		cards.sort((a, b) => {
			const daysA = parseInt(a.getAttribute('data-overdue-days') || '0');
			const daysB = parseInt(b.getAttribute('data-overdue-days') || '0');

			if (this.sortOrder === 'oldest-first') {
				// Most overdue first (higher days = earlier)
				return daysB - daysA;
			} else {
				// Least overdue first (lower days = earlier)
				return daysA - daysB;
			}
		});

			// Re-append cards in sorted order
		cards.forEach(card => grid.appendChild(card));
	}

	private async openCardFile(filePath: string): Promise<void> {
		this.plugin.rememberReviewListLeaf(this.leaf);
		const file = this.app.vault.getAbstractFileByPath(filePath);

		if (!(file instanceof TFile)) {
			await this.app.workspace.openLinkText(filePath, '/', 'tab');
			return;
		}

		const markdownLeaves = this.app.workspace.getLeavesOfType('markdown');
		const leaf = this.reviewCardLeaf && markdownLeaves.includes(this.reviewCardLeaf)
			? this.reviewCardLeaf
			: this.app.workspace.getLeaf('tab');

		this.reviewCardLeaf = leaf;
		await leaf.openFile(file);
		this.plugin.rememberReviewCardLeaf(leaf);
		await this.app.workspace.revealLeaf(leaf);
		// Wait for file to open and switch to preview mode if setting is enabled
		if (this.plugin.settings.openInPreviewMode) {
			window.setTimeout(() => {
				const view = this.app.workspace.getActiveViewOfType(MarkdownView);
				if (view && view.file?.path === filePath) {
					// Find the leaf containing this view
					const leaves = this.app.workspace.getLeavesOfType('markdown');
					const leaf = leaves.find(l => l.view === view);
					if (leaf) {
						const currentState = leaf.getViewState();
						void leaf.setViewState({
							type: 'markdown',
							state: { ...currentState.state, mode: 'preview' }
						});
					}
				}
			}, 100);
		}
	}

	async onOpen(): Promise<void> {
		this.containerEl.addClass('mm-view');
		await this.renderContent();

		// Wrap in arrow function to preserve proper typing
		const refreshContent = (): void => {
			void this.renderContent();
		};

		// Add event handler for activation of the tab
		this.registerEvent(
			this.app.workspace.on('active-leaf-change', (leaf) => {
				if (leaf?.view instanceof ReviewListView && leaf.view === this) {
					refreshContent();
				}
			})
		);

		this.registerEvent(
			this.plugin.events.on(PLUGIN_EVENTS.CARD_UPDATED, refreshContent)
		);

		this.registerEvent(
			this.plugin.events.on(PLUGIN_EVENTS.SETTINGS_UPDATED, refreshContent)
		);
	}

	async onClose(): Promise<void> {
		// Remove document click handler to prevent memory leak
		if (this.documentClickHandler && this.documentClickHandlerDocument) {
			this.documentClickHandlerDocument.removeEventListener('click', this.documentClickHandler);
			this.documentClickHandler = null;
			this.documentClickHandlerDocument = null;
		}
		this.containerEl.empty();
		await Promise.resolve();
	}
}

class DeleteTestConfirmModal extends Modal {
	private readonly title: string;
	private readonly message: string;
	private readonly confirmText: string;
	private readonly cancelText: string;
	private resolveResult: ((confirmed: boolean) => void) | null = null;
	private hasResolved = false;

	constructor(app: App, title: string, message: string, confirmText: string, cancelText: string) {
		super(app);
		this.title = title;
		this.message = message;
		this.confirmText = confirmText;
		this.cancelText = cancelText;
	}

	openAndGetResult(): Promise<boolean> {
		return new Promise((resolve) => {
			this.resolveResult = resolve;
			this.open();
		});
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass('mm-delete-test-modal');
		contentEl.createEl('h2', {
			cls: 'mm-delete-test-modal-title',
			text: this.title,
		});
		contentEl.createEl('p', {
			cls: 'mm-delete-test-modal-message',
			text: this.message,
		});

		const actions = contentEl.createDiv({ cls: 'mm-delete-test-modal-actions' });
		const cancelButton = actions.createEl('button', {
			text: this.cancelText,
			attr: { type: 'button' },
		});
		const confirmButton = actions.createEl('button', {
			cls: 'mod-warning',
			text: this.confirmText,
			attr: { type: 'button' },
		});

		cancelButton.addEventListener('click', () => {
			this.resolveWithResult(false);
			this.close();
		});
		confirmButton.addEventListener('click', () => {
			this.resolveWithResult(true);
			this.close();
		});
	}

	onClose(): void {
		this.contentEl.empty();
		this.resolveWithResult(false);
	}

	private resolveWithResult(confirmed: boolean): void {
		if (this.hasResolved) {
			return;
		}

		this.hasResolved = true;
		this.resolveResult?.(confirmed);
	}
}
