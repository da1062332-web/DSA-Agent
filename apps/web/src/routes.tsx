// Route table (owner: Dev 1). Every MVP route from Assignment Matrix §5 exists from Gate 0.
// Each feature folder exports `routes` from its own routes.tsx and they are composed here automatically,
// so feature owners never edit this file.
import { Navigate, type RouteObject } from 'react-router-dom';
import { AcceptInvitationPage } from './auth/AcceptInvitationPage';
import { LoginPage, MfaRedirect } from './auth/LoginPage';
import { ForgotPasswordPage, ResetPasswordPage } from './auth/PasswordPages';
import { ProfileSettingsPage } from './auth/ProfileSettingsPage';
import { SecurityPage } from './auth/SecurityPage';
import { PublicUploadPage } from './features/document-sharing/PublicUploadPage';
import { PartnerSignupPage } from './features/partner-portal/PartnerSignupPage'; // F-09 (Bhushan)
import { PublicApplyPage } from './features/partner-portal/PublicApplyPage'; // F-09 (Bhushan)
import { PublicFeedbackPage } from './features/feedback/PublicFeedbackPage'; // F-07 (Prathamesh; built by Bhushan)
import { StatusPage } from './features/status-link/StatusPage';
import { FieldPage } from './pwa/FieldPage'; // P3-02 (Dipanshu)
import { AppLayout } from './shell/AppLayout';
import { HomePage } from './shell/HomePage';
import { RoleDashboardRouter } from './features/dashboard/RoleDashboardRouter';
import { NotFoundPage } from './shell/NotFoundPage';
import { RouteErrorBoundary } from './shell/RouteErrorBoundary';

const featureModules = import.meta.glob<{ routes: RouteObject[] }>('./features/*/routes.tsx', {
  eager: true,
});

// A feature whose routes did not load (a stale dev server, a failed import) is skipped and named in the console, so one
// broken feature cannot take the whole app down with a router error.
export const featureRoutes: RouteObject[] = Object.entries(featureModules).flatMap(([file, m]) => {
  if (!Array.isArray(m?.routes)) {
    console.error(
      `Routes missing for ${file}: restart the dev server (npm run dev -- --force) if this persists.`,
    );
    return [];
  }
  return m.routes.filter((r): r is RouteObject => !!r);
});

export const routes: RouteObject[] = [
  {
    // P4-13 9.2.2: one error boundary over every page, public pages included, so no route falls back to the router's raw error page.
    errorElement: <RouteErrorBoundary />,
    children: [
      { path: '/login', element: <LoginPage /> },
      { path: '/mfa', element: <MfaRedirect /> },
      { path: '/forgot-password', element: <ForgotPasswordPage /> },
      { path: '/reset-password', element: <ResetPasswordPage /> },
      { path: '/accept-invitation', element: <AcceptInvitationPage /> },
      { path: '/upload/:token', element: <PublicUploadPage /> },
      { path: '/status/:token', element: <StatusPage /> },
      // F-09 (Bhushan): the partner sign-up behind an invite link; no sign-in.
      { path: '/partner-signup/:token', element: <PartnerSignupPage /> },
      // F-09 (Bhushan): the customer's enquiry form behind a partner's referral link and QR; no sign-in.
      { path: '/apply/:token', element: <PublicApplyPage /> },
      // F-07: the customer's one-question feedback page behind the link sent after disbursement.
      { path: '/feedback/:token', element: <PublicFeedbackPage /> },
      // P3-02 (Dipanshu): field mode works with no signal, so it does not wait for /v1/me like the pages inside AppLayout.
      { path: '/field', element: <FieldPage /> },
      {
        element: <AppLayout />,
        errorElement: <RouteErrorBoundary />,
        children: [
          { path: '/', element: <RoleDashboardRouter /> },
          { path: '/account/security', element: <SecurityPage /> },
          { path: '/account/profile', element: <ProfileSettingsPage /> },
          // DEF-R11-13: the dashboard is the home page; /dashboard (named in the workflow guide and in old links) goes there.
          { path: '/dashboard', element: <Navigate to="/" replace /> },
          ...featureRoutes,
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];
