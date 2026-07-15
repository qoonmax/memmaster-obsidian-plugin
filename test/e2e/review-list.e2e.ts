import { $, $$, browser, expect } from '@wdio/globals';
import { after, beforeEach, describe, it } from 'mocha';
import { obsidianPage } from 'wdio-obsidian-service';

const REVIEW_LIST_VIEW_TYPE = 'review-list-view';
const OPEN_REVIEW_LIST_COMMAND = 'memmaster:open-review-list-view';

async function closeReviewLists(): Promise<void> {
	await browser.executeObsidian(({ app }, viewType) => {
		app.workspace.getLeavesOfType(viewType).forEach((leaf) => leaf.detach());
	}, REVIEW_LIST_VIEW_TYPE);
}

async function configurePlugin(): Promise<void> {
	await browser.executeObsidian(async ({ plugins }) => {
		Object.assign(plugins.memmaster.settings, {
			sourceMode: 'tag',
			tagName: 'flashcard',
			testsEnabled: false,
			autoGenerateTestsOnFirstReview: false,
		});
		await plugins.memmaster.saveSettings();
	});
}

async function openReviewList(): Promise<void> {
	await closeReviewLists();
	await browser.executeObsidianCommand(OPEN_REVIEW_LIST_COMMAND);
	await $('.mm-card-grid').waitForExist();
}

async function getVisibleCardNames(): Promise<string[]> {
	const cards = await $$('.mm-card:not(.mm-hidden)');
	const names: string[] = [];

	for (const card of cards) {
		const name = await card.getAttribute('data-filename');
		if (name) {
			names.push(name);
		}
	}

	return names;
}

describe('MemMaster review list', () => {
	beforeEach(async () => {
		await obsidianPage.resetVault();
		await configurePlugin();
		await closeReviewLists();
	});

	after(async () => {
		await closeReviewLists();
	});

	it('shows due cards and excludes cards scheduled for the future', async () => {
		await openReviewList();

		await browser.waitUntil(async () => (await getVisibleCardNames()).length === 2);

		const cardNames = (await getVisibleCardNames()).sort();
		expect(cardNames).toEqual(['capital of spain', 'photosynthesis']);
	});

	it('filters cards by their content and tags', async () => {
		await openReviewList();

		const searchInput = await $('.mm-search-input');
		await searchInput.setValue('chemical energy');

		await browser.waitUntil(async () => (await getVisibleCardNames()).length === 1);
		expect(await getVisibleCardNames()).toEqual(['photosynthesis']);

		await searchInput.setValue('#geography');
		await browser.waitUntil(async () => (await getVisibleCardNames()).length === 1);
		expect(await getVisibleCardNames()).toEqual(['capital of spain']);

		await searchInput.setValue('missing card');
		await expect($('.mm-no-search-results')).toBeDisplayed();
	});

	it('reviews a card and removes it from the due list', async () => {
		await openReviewList();
		await $('.mm-card[data-filename="photosynthesis"]').click();

		const goodButton = await $('.mm-good-button');
		await goodButton.waitForDisplayed({ timeout: 15_000 });
		await goodButton.click();

		await browser.waitUntil(async () => {
			const content = await obsidianPage.read('Photosynthesis.md');
			return content.includes('memmaster-fsrs-state:');
		}, {
			timeout: 10_000,
			timeoutMsg: 'MemMaster did not persist FSRS metadata after reviewing the card',
		});

		await openReviewList();
		await browser.waitUntil(async () => (await getVisibleCardNames()).length === 1);
		expect(await getVisibleCardNames()).toEqual(['capital of spain']);
	});
});
