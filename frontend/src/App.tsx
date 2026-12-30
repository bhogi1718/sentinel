import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { ForgotPasswordPage } from "@/features/auth/ForgotPasswordPage";
import { ResetPasswordPage } from "@/features/auth/ResetPasswordPage";
import { VerifyEmailPage } from "@/features/auth/VerifyEmailPage";
import { LoginPage } from "@/features/auth/LoginPage";
import { InvitePage } from "@/features/auth/InvitePage";
import { SignupPage } from "@/features/auth/SignupPage";
import { LandingPage } from "@/features/marketing/LandingPage";
import { MarketingLayout } from "@/features/marketing/MarketingLayout";
import { NotFoundPage } from "@/features/marketing/NotFoundPage";
import { PricingPage } from "@/features/marketing/PricingPage";
import { PrivacyPage, TermsPage } from "@/features/marketing/LegalPage";
import { ProtectedRoute } from "@/features/auth/ProtectedRoute";
import { DeviceLayout } from "@/features/device/DeviceLayout";
import { NoOrganizationPage } from "@/features/org/NoOrganizationPage";
import { OrgIndexRedirect } from "@/features/org/OrgIndexRedirect";
import { OrgScope } from "@/features/org/OrgScope";
import { RequirePermission } from "@/features/org/RequirePermission";
import { routes } from "@/lib/routes";

const DashboardPage = lazy(() =>
  import("@/features/dashboard/DashboardPage").then((m) => ({
    default: m.DashboardPage,
  })),
);
const DevicePage = lazy(() =>
  import("@/features/device/DevicePage").then((m) => ({
    default: m.DevicePage,
  })),
);
const DevicesPage = lazy(() =>
  import("@/features/devices/DevicesPage").then((m) => ({
    default: m.DevicesPage,
  })),
);
const AlertsPage = lazy(() =>
  import("@/features/alerts/AlertsPage").then((m) => ({
    default: m.AlertsPage,
  })),
);
const ScriptsPage = lazy(() =>
  import("@/features/scripts/ScriptsPage").then((m) => ({
    default: m.ScriptsPage,
  })),
);
const ProgramsPage = lazy(() =>
  import("@/features/programs/ProgramsPage").then((m) => ({
    default: m.ProgramsPage,
  })),
);
const AuditLogPage = lazy(() =>
  import("@/features/audit/AuditLogPage").then((m) => ({
    default: m.AuditLogPage,
  })),
);
const EventsPage = lazy(() =>
  import("@/features/events/EventsPage").then((m) => ({
    default: m.EventsPage,
  })),
);
const FilesPage = lazy(() =>
  import("@/features/files/FilesPage").then((m) => ({ default: m.FilesPage })),
);
const ProcessesPage = lazy(() =>
  import("@/features/processes/ProcessesPage").then((m) => ({
    default: m.ProcessesPage,
  })),
);
const EventLogPage = lazy(() =>
  import("@/features/eventlog/EventLogPage").then((m) => ({
    default: m.EventLogPage,
  })),
);
const ServicesPage = lazy(() =>
  import("@/features/services/ServicesPage").then((m) => ({
    default: m.ServicesPage,
  })),
);
const TeamPage = lazy(() =>
  import("@/features/team/TeamPage").then((m) => ({
    default: m.TeamPage,
  })),
);
const SettingsPage = lazy(() =>
  import("@/features/settings/SettingsPage").then((m) => ({
    default: m.SettingsPage,
  })),
);

/// Console URLs from before organizations existed. Old bookmarks still
/// land in the console instead of on a 404.
const LEGACY_CONSOLE_PATHS = [
  "/dashboard",
  "/device",
  "/events",
  "/files",
  "/processes",
  "/settings",
];

export function App() {
  return (
    <Suspense
      fallback={<div className="p-8 text-sm text-slate-400">Loading...</div>}
    >
      <Routes>
        {/* The public site. */}
        <Route element={<MarketingLayout />}>
          <Route path={routes.home} element={<LandingPage />} />
          <Route path={routes.pricing} element={<PricingPage />} />
          <Route path={routes.terms} element={<TermsPage />} />
          <Route path={routes.privacy} element={<PrivacyPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>

        <Route path={routes.login} element={<LoginPage />} />
        <Route path={routes.signup} element={<SignupPage />} />
        <Route path={routes.forgotPassword} element={<ForgotPasswordPage />} />
        <Route path={routes.resetPassword} element={<ResetPasswordPage />} />
        <Route path={routes.verifyEmail} element={<VerifyEmailPage />} />
        <Route path="/invite/:token" element={<InvitePage />} />
        {LEGACY_CONSOLE_PATHS.map((path) => (
          <Route
            key={path}
            path={path}
            element={<Navigate to={routes.app} replace />}
          />
        ))}

        <Route element={<ProtectedRoute />}>
          <Route path={routes.app} element={<OrgIndexRedirect />} />
          <Route
            path={routes.noOrganization}
            element={<NoOrganizationPage />}
          />

          {/* Every organization page: the org comes from the URL, is checked
            against the user's memberships, and is provided to all below. */}
          <Route path="/o/:orgId" element={<OrgScope />}>
            <Route element={<DashboardLayout />}>
              <Route index element={<DashboardPage />} />
              <Route path="devices" element={<DevicesPage />} />
              <Route path="devices/:deviceId" element={<DeviceLayout />}>
                <Route index element={<DevicePage />} />
                <Route
                  path="processes"
                  element={
                    <RequirePermission permission="processes:view">
                      <ProcessesPage />
                    </RequirePermission>
                  }
                />
                <Route
                  path="event-log"
                  element={
                    <RequirePermission permission="processes:view">
                      <EventLogPage />
                    </RequirePermission>
                  }
                />
                <Route
                  path="services"
                  element={
                    <RequirePermission permission="processes:view">
                      <ServicesPage />
                    </RequirePermission>
                  }
                />
                <Route
                  path="files"
                  element={
                    <RequirePermission permission="files:access">
                      <FilesPage />
                    </RequirePermission>
                  }
                />
              </Route>
              <Route path="events" element={<EventsPage />} />
              <Route path="alerts" element={<AlertsPage />} />
              <Route path="programs" element={<ProgramsPage />} />
              <Route
                path="scripts"
                element={
                  <RequirePermission permission="scripts:view">
                    <ScriptsPage />
                  </RequirePermission>
                }
              />
              <Route
                path="audit"
                element={
                  <RequirePermission permission="audit:view">
                    <AuditLogPage />
                  </RequirePermission>
                }
              />
              <Route path="team" element={<TeamPage />} />
              <Route path="settings" element={<SettingsPage />} />
            </Route>
          </Route>
        </Route>
      </Routes>
    </Suspense>
  );
}
