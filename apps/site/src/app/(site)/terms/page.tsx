import type { Metadata } from "next";
import Link from "next/link";
import { PageHero, PageSection } from "@/components/page/page-shell";
import { contactUrl, repoUrl } from "@/data/content";

export const metadata: Metadata = {
  title: "Terms",
  description:
    "Terms for Skriuw accounts, sync and public links, including how to report a shared page.",
  alternates: { canonical: "/terms/" },
};

export default function TermsPage() {
  return (
    <>
      <PageHero
        title="Terms."
        lede="These cover Skriuw's hosted service: accounts, sync and public links. The software itself is open source. Last updated 25 December 2026."
        actions={[]}
      />

      <PageSection lead="The software" trail="and the service.">
        <div className="doc-prose">
          <p>
            The apps are licensed under the <a href={`${repoUrl}/blob/daddy/LICENSE`}>license</a> in
            the repository. The hosted service is free and comes without a warranty or an uptime
            promise. Keep your own backups or exports.
          </p>
          <p>
            Sync storage and request rates are limited per workspace. You can stop using the service
            and delete your account at any time in Settings, Account.
          </p>
        </div>
      </PageSection>

      <PageSection lead="Public links" trail="are your publication.">
        <div className="doc-prose">
          <p>
            You are responsible for what you share. Do not publish content that is illegal, that you
            have no right to publish, that exposes another person&apos;s private information, or
            that spreads malware or phishing.
          </p>
        </div>
      </PageSection>

      <PageSection lead="Report" trail="a shared page.">
        <div className="doc-prose" id="report">
          <p>
            <a href={contactUrl}>Open an issue on GitHub</a> and say what is wrong. Issues are
            public, so do not paste private information. Say that you will send the link privately.
          </p>
          <p>
            We can remove a shared page that breaks these terms without touching the rest of the
            account. Its text and images are deleted at once. A record of the removal, without the
            content, stays as long as the account exists. The owner can ask for a review the same
            way. See also <Link href="/privacy/">privacy</Link>.
          </p>
        </div>
      </PageSection>
    </>
  );
}
