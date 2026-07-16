import { Notice, setIcon } from 'obsidian';

export function showPersistentErrorNotice(message: string, closeLabel: string): Notice {
	const fragment = document.createDocumentFragment();
	const content = document.createElement('div');
	content.className = 'mm-error-notice-content';
	content.setAttribute('role', 'alert');

	const messageEl = document.createElement('span');
	messageEl.className = 'mm-error-notice-message';
	messageEl.textContent = message;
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
	closeButton.addEventListener('click', () => notice.hide());
	return notice;
}
