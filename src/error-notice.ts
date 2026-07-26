import { Notice, setIcon } from 'obsidian';

export interface PersistentErrorNoticeLink {
	text: string;
	href: string;
	onClick: () => void | Promise<void>;
}

export function showPersistentErrorNotice(
	message: string,
	closeLabel: string,
	link?: PersistentErrorNoticeLink
): Notice {
	const fragment = createFragment();
	const content = fragment.createDiv({
		cls: 'mm-error-notice-content',
		attr: { role: 'alert' },
	});

	const messageEl = content.createDiv({ cls: 'mm-error-notice-message' });

	messageEl.createSpan({ text: message });

	if (link) {
		const linkEl = messageEl.createEl('a', {
			cls: 'mm-error-notice-link',
			text: link.text,
			href: link.href,
		});
		linkEl.dataset.href = link.href;
		linkEl.title = link.href;
		linkEl.addEventListener('click', (event) => {
			event.preventDefault();
			void link.onClick();
		});
	}

	const closeButton = content.createEl('button', {
		cls: 'mm-error-notice-close',
		type: 'button',
		attr: { 'aria-label': closeLabel },
	});
	closeButton.title = closeLabel;
	setIcon(closeButton, 'x');

	const notice = new Notice(fragment, 0);
	content.closest('.notice')?.classList.add('mm-error-notice');
	closeButton.addEventListener('click', () => notice.hide());
	return notice;
}
