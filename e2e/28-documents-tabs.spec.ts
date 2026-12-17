import { test, expect } from '@playwright/test';
import { PERSONAS } from './helpers/mock-session';
import { AuthPage } from './pages';

// One "Documents" item in the sidebar. Document sharing, Verification and the Verification workbench open as tabs on top of the Documents
// page, for the people who may open them.
test.describe('Documents menu item with tabs', () => {
  test('TC-DOC-TABS-01: the menu has one Documents item and the verification screens are tabs on its page', async ({
    page,
  }) => {
    const authPage = new AuthPage(page);
    await authPage.loginAs(PERSONAS.docVerifier, '/documents');

    await expect(page.getByTestId('shell.nav.documents')).toBeVisible();
    for (const gone of ['verification', 'verification-workbench', 'document-sharing'])
      await expect(page.getByTestId(`shell.nav.${gone}`)).toHaveCount(0);

    const tabs = page.getByTestId('documents.section-tabs');
    await expect(tabs).toBeVisible();
    await expect(page.getByTestId('documents.section-tab.documents')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByTestId('documents.section-tab.verification')).toBeVisible();
    // The check workbench is not a tab: it opens from the verification list and the verifier's dashboard.
    await expect(page.getByTestId('documents.section-tab.verification-workbench')).toHaveCount(0);
    // The verifier may not make customer upload links.
    await expect(page.getByTestId('documents.section-tab.document-sharing')).toHaveCount(0);
    await page.screenshot({ path: 'test-results/documents-tabs.png' });

    // A tab opens its own page; the Documents menu item stays current and the tab is selected.
    await page.getByTestId('documents.section-tab.verification').click();
    await expect(page).toHaveURL(/\/verifications$/);
    await expect(page.getByTestId('documents.section-tab.verification')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByTestId('shell.nav.documents')).toHaveClass(/active/);

    // The workbench page still opens from the list, and stays under the Verification tab.
    await page.getByTestId('verification.open-workbench').click();
    await expect(page).toHaveURL(/\/verifications\/workbench$/);
    await expect(page.getByTestId('documents.section-tab.verification')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByTestId('shell.nav.documents')).toHaveClass(/active/);

    await page.getByTestId('documents.section-tab.documents').click();
    await expect(page).toHaveURL(/\/documents$/);
  });

  test('TC-DOC-TABS-02: the menu item opens the Documents page', async ({ page }) => {
    const authPage = new AuthPage(page);
    await authPage.loginAs(PERSONAS.docVerifier, '/verifications');
    await expect(page.getByTestId('shell.nav.documents')).toHaveClass(/active/);
    await page.getByTestId('shell.nav.documents').click();
    await expect(page).toHaveURL(/\/documents$/);
  });
});
