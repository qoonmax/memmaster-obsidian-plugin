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
	const fragment = document.createDocumentFragment();
	const content = document.createElement('div');
	content.className = 'mm-error-notice-content';
	content.setAttribute('role', 'alert');

	const messageEl = document.createElement('div');
	messageEl.className = 'mm-error-notice-message';

	const messageText = document.createElement('span');
	messageText.textContent = message;
	messageEl.appendChild(messageText);

	if (link) {
		const linkEl = document.createElement('a');
		linkEl.className = 'mm-error-notice-link';
		linkEl.textContent = link.text;
		linkEl.href = link.href;
		linkEl.dataset.href = link.href;
		linkEl.title = link.href;
		linkEl.addEventListener('click', (event) => {
			event.preventDefault();
			void link.onClick();
		});
		messageEl.appendChild(linkEl);
	}

	content.appendChild(messageEl);

	const closeButton = document.createElement('button');
	closeButton.className = 'mm-error-notice-close';
	closeButton.type = 'button';
	closeButton.setAttribute('aria-label', closeLabel);
	closeButton.title = closeLabel;
	setIcon(closeButton, 'x');
	content.appendChild(closeButton);
	fragment.appendChild(content);

	const notice = new Notice(fragment, 0);
	content.closest('.notice')?.classList.add('mm-error-notice');
	closeButton.addEventListener('click', () => notice.hide());
	return notice;
}
