import { BasePage } from './BasePage';

/**
 * LenderCasePage encapsulates the application workspace's lender attempts panel (MOD-LCS): package build, lender
 * submission, lender query and query response (QA plan Module 08 steps 1-6).
 */
export class LenderCasePage extends BasePage {
  readonly checklistCard = this.page.getByTestId('checklist-card');
  readonly panel = this.page.locator('[data-slot="application.lender-cases"]');

  readonly moreActionsBtn = this.panel.getByRole('button', { name: 'More actions' });
  readonly buildPackageMenuItem = this.page.getByRole('menuitem', { name: 'Build Package' });
  readonly submitBtn = this.panel.getByRole('button', { name: 'Submit', exact: true });
  readonly raiseQueryMenuItem = this.page.getByRole('menuitem', { name: 'Raise Query' });
  readonly respondBtn = this.panel.getByRole('button', { name: 'Respond to Query' });

  readonly downloadPackageMenuItem = this.page.getByRole('menuitem', { name: 'Download package' });

  readonly submitDialog = this.page.getByRole('dialog', { name: 'Submit Package to Banking partner' });
  readonly channelSelect = this.submitDialog.getByRole('combobox', { name: 'Submission Channel' });
  /** The note that says the full package downloads on confirm; shown for a portal, an email and a branch docket, not for the API. */
  readonly packageNote = this.submitDialog.getByTestId('lender-case.submit.package-note');
  /** Offered only to people who may reveal identity details: fills PAN, date of birth, mobile and email on the bank form. */
  readonly identityCheckbox = this.submitDialog.getByTestId('lender-case.submit.identity');
  readonly identityReasonInput = this.submitDialog.getByTestId('lender-case.submit.identity-reason');
  readonly lenderReferenceInput = this.submitDialog.getByLabel(
    'Banking Partner Reference / Application Number',
  );
  readonly confirmSubmissionBtn = this.submitDialog.getByRole('button', { name: /Confirm Submission/ });

  readonly updateStatusBtn = this.panel.getByTestId('lender-case.update-status');
  readonly statusDialog = this.page.getByRole('dialog', { name: 'Update Case Status' });
  readonly targetStatusSelect = this.statusDialog.getByRole('combobox', { name: 'Target Status' });
  readonly declineReasonSelect = this.statusDialog.getByRole('combobox', { name: 'Decline Reason Code' });

  readonly queryDialog = this.page.getByRole('dialog', { name: 'Raise Banking Partner Query' });
  readonly queryTextInput = this.queryDialog.getByLabel(/Query Description/);
  readonly raiseQueryBtn = this.queryDialog.getByRole('button', { name: 'Raise Query' });

  readonly responseDialog = this.page.getByRole('dialog', { name: 'Respond to Banking Partner Query' });
  readonly responseTextInput = this.responseDialog.getByLabel(/Response Details/);
  readonly submitResponseBtn = this.responseDialog.getByRole('button', { name: 'Submit Response' });

  /**
   * The loan file opens on its overview; "Continue application" opens the steps, one stage at a time (2026-11-28 redesign). Open
   * the steps if needed, then the stage that holds the card.
   */
  async openStage(stage: 'draft' | 'documents' | 'review' | 'ready' | 'lender' | 'disbursed'): Promise<void> {
    const continueBtn = this.page.getByTestId('application.continue');
    // Wait until the page has rendered either mode, so the check below does not race the first load.
    await continueBtn
      .or(this.page.getByTestId('application.step-footer'))
      .first()
      .waitFor({ state: 'visible' });
    if (await continueBtn.isVisible()) await this.click(continueBtn, 600);
    await this.click(this.page.getByTestId(`application.stage-${stage}`), 600);
  }

  /** The status chip in the panel's attempts table. */
  statusChip(status: string) {
    return this.panel.getByText(status, { exact: true });
  }

  async buildPackage(): Promise<void> {
    await this.click(this.moreActionsBtn, 600);
    await this.click(this.buildPackageMenuItem, 1500);
  }

  /** Opens the Submit dialog (a draft case is bundled and locked first, when it is confirmed). */
  async openSubmitDialog(): Promise<void> {
    await this.click(this.submitBtn, 1200);
    await this.submitDialog.waitFor({ state: 'visible' });
  }

  /** Picks the submission channel by the name the dialog shows, for example "Direct Banking partner API". */
  async chooseChannel(name: string): Promise<void> {
    await this.click(this.channelSelect, 600);
    await this.click(this.page.getByRole('option', { name }), 600);
  }

  /** Confirms with the reference field left as the dialog filled it. */
  async confirmSubmissionAsFilled(): Promise<void> {
    await this.click(this.confirmSubmissionBtn, 1500);
  }

  async confirmSubmission(lenderReference: string): Promise<void> {
    await this.type(this.lenderReferenceInput, lenderReference);
    await this.click(this.confirmSubmissionBtn, 1500);
  }

  /** Opens the dialog and confirms with the default channel (the banking partner's portal). */
  async openSubmission(lenderReference: string): Promise<void> {
    await this.openSubmitDialog();
    await this.confirmSubmission(lenderReference);
  }

  /** The row menu's Download package: the application and the locked documents as one file. */
  async downloadPackageFromMenu(): Promise<void> {
    await this.click(this.moreActionsBtn, 600);
    await this.click(this.downloadPackageMenuItem, 1200);
  }

  async raiseQuery(text: string): Promise<void> {
    await this.click(this.moreActionsBtn, 600);
    await this.click(this.raiseQueryMenuItem, 1200);
    await this.type(this.queryTextInput, text);
    await this.click(this.raiseQueryBtn, 1500);
  }

  async respondToQuery(text: string): Promise<void> {
    await this.click(this.respondBtn, 1200);
    await this.type(this.responseTextInput, text);
    await this.click(this.submitResponseBtn, 1500);
  }
}
