import { App, Modal } from 'obsidian';

export interface ConfirmModalOptions {
	title: string;
	message: string;
	confirmText: string;
	cancelText: string;
}

class ConfirmModal extends Modal {
	private readonly options: ConfirmModalOptions;
	private resolveResult: ((confirmed: boolean) => void) | null = null;
	private hasResolved = false;

	constructor(app: App, options: ConfirmModalOptions) {
		super(app);
		this.options = options;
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
		contentEl.addClass('mm-confirm-modal');
		contentEl.createEl('h2', {
			cls: 'mm-confirm-modal-title',
			text: this.options.title,
		});
		contentEl.createEl('p', {
			cls: 'mm-confirm-modal-message',
			text: this.options.message,
		});

		const actions = contentEl.createDiv({ cls: 'mm-confirm-modal-actions' });
		const cancelButton = actions.createEl('button', {
			text: this.options.cancelText,
			attr: { type: 'button' },
		});
		const confirmButton = actions.createEl('button', {
			cls: 'mod-warning',
			text: this.options.confirmText,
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

export function confirmAction(app: App, options: ConfirmModalOptions): Promise<boolean> {
	return new ConfirmModal(app, options).openAndGetResult();
}
