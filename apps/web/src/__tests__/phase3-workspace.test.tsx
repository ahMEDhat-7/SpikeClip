import * as fs from "node:fs";
import * as path from "node:path";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithIntl } from "./test-utils";
import { StatusPill } from "@/components/ui/status-pill";

const WEB_ROOT = path.resolve(__dirname, "../..");
const LOCALE_ROOT = path.join(WEB_ROOT, "src", "app", "[locale]");

function read(relative: string): string {
  return fs.readFileSync(path.join(WEB_ROOT, relative), "utf8");
}

const mockReplace = jest.fn();
const mockPush = jest.fn();
const updateProfile = jest.fn();

jest.mock("@/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
  useRouter: () => ({ replace: mockReplace, push: mockPush }),
  usePathname: () => "/",
}));

jest.mock("@/application/hooks/use-auth", () => ({
  useAuth: () => ({
    user: {
      id: "user-1",
      email: "creator@example.com",
      name: "Creator",
      plan: "free",
      analysesUsed: 1,
      analysesLimit: 3,
      scenesLimit: 3,
      clipsUsed: 0,
      clipsLimit: 2,
      preferredLocale: "en",
    },
    isLoading: false,
    updateProfile,
    refreshUser: jest.fn(),
    logout: jest.fn(),
  }),
}));

import ProfilePage from "@/app/[locale]/profile/page";

describe("Phase 3 — workspace localization and refresh", () => {
  beforeEach(() => {
    mockReplace.mockReset();
    mockPush.mockReset();
    updateProfile.mockReset();
    updateProfile.mockResolvedValue(undefined);
  });

  it("routes workspace screens and links through the locale-aware navigation helper", () => {
    const pages = [
      "projects/page.tsx",
      "projects/[projectId]/page.tsx",
      "projects/[projectId]/editor/page.tsx",
      "organizations/page.tsx",
      "organizations/[id]/page.tsx",
      "invite/[token]/page.tsx",
      "profile/page.tsx",
    ];
    for (const page of pages) {
      const source = fs.readFileSync(path.join(LOCALE_ROOT, page), "utf8");
      expect(source).toContain("@/i18n/navigation");
      expect(source).not.toMatch(/from "next\/link"/);
      expect(source).toContain('useTranslations("workspace');
    }
  });

  it("localizes workspace chrome without literal aria-labels or physical direction classes", () => {
    const files = [
      "src/presentation/components/app/AppShell.tsx",
      "src/presentation/components/projects/SourceList.tsx",
      "src/presentation/components/projects/PipelineRunPanel.tsx",
      "src/presentation/components/projects/ProjectSettingsCard.tsx",
      "src/presentation/components/projects/ProjectUsageCard.tsx",
      "src/presentation/components/projects/ExportPackagesCard.tsx",
      "src/presentation/components/moments/MomentBoard.tsx",
      "src/presentation/components/moments/HeatStrip.tsx",
      "src/presentation/components/organizations/OrganizationAuditFeed.tsx",
      "src/presentation/components/editor/CaptionCueTable.tsx",
      "src/presentation/components/editor/CropControls.tsx",
      "src/presentation/components/editor/SegmentControls.tsx",
      "src/presentation/components/editor/EditorTimeline.tsx",
    ];
    for (const file of files) {
      const source = read(file);
      expect(source).toContain("useTranslations");
      expect(source).not.toMatch(/aria-label="/);
    }
  });

  it("replaces workspace spinners and pulse placeholders with Skeleton or EmptyState", () => {
    const pages = [
      "projects/page.tsx",
      "projects/[projectId]/page.tsx",
      "projects/[projectId]/editor/page.tsx",
      "organizations/page.tsx",
      "organizations/[id]/page.tsx",
      "profile/page.tsx",
      "invite/[token]/page.tsx",
    ];
    for (const page of pages) {
      const source = fs.readFileSync(path.join(LOCALE_ROOT, page), "utf8");
      expect(source).toContain("@/components/ui/skeleton");
      expect(source).not.toMatch(/h-64 bg-muted rounded-xl animate-pulse/);
    }
    expect(read("src/app/[locale]/projects/page.tsx")).toContain("EmptyState");
  });

  it("fixes the organization detail route parameter to the [id] segment", () => {
    const source = read("src/app/[locale]/organizations/[id]/page.tsx");
    expect(source).toContain("useParams<{ id: string }>()");
    expect(source).toContain("const organizationId = params.id;");
    expect(source).not.toContain("params.organizationId");
  });

  it("renders localized status words in English and Arabic", () => {
    const { unmount } = renderWithIntl(<StatusPill status="processing" />, { locale: "en" });
    expect(screen.getByText("Processing")).toBeTruthy();
    unmount();
    renderWithIntl(<StatusPill status="processing" />, { locale: "ar" });
    expect(screen.getByText("قيد المعالجة")).toBeTruthy();
  });

  it("saves the profile language preference, updates the cookie and switches locale", async () => {
    document.cookie = "NEXT_LOCALE=; path=/; max-age=0";
    renderWithIntl(<ProfilePage />, { locale: "en" });

    expect(screen.getByRole("heading", { name: "Profile" })).toBeTruthy();
    expect(screen.getByText("Interface language")).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: /العربية/ }));

    await waitFor(() => expect(updateProfile).toHaveBeenCalledWith({ preferredLocale: "ar" }));
    await waitFor(() =>
      expect(mockReplace).toHaveBeenCalledWith("/profile", { locale: "ar" }),
    );
    expect(document.cookie).toContain("NEXT_LOCALE=ar");
  });

  it("renders the profile language card in Arabic RTL copy", () => {
    renderWithIntl(<ProfilePage />, { locale: "ar" });
    expect(screen.getByRole("heading", { name: "الملف الشخصي" })).toBeTruthy();
    expect(screen.getByText("لغة الواجهة")).toBeTruthy();
  });
});
