import type { Metadata } from "next";
import Link from "next/link";
import { PageHero, PageSection } from "@/components/page/page-shell";
import { contactUrl } from "@/data/content";
import { RecordingChoice } from "@/modules/analytics/recording-choice";

export const metadata: Metadata = {
  title: "Privacy",
  description:
    "What Skriuw stores on your device, what leaves it, and what Skriuw's server and this website keep.",
  alternates: { canonical: "/privacy/" },
};

export default function PrivacyPage() {
  return (
    <>
      <PageHero
        title="Privacy."
        lede="Skriuw works without an account, and your notes stay on your device until you turn on a feature that sends them somewhere. Last updated 28 December 2026."
        actions={[]}
      />

      <PageSection lead="On your device" trail="without an account.">
        <div className="doc-prose">
          <p>
            The desktop app keeps your notes in a local SQLite database, and the browser app keeps
            them in your browser&apos;s own storage. Nothing syncs until you create an account and
            turn sync on. The apps send no analytics, crash reports or advertising identifiers.
          </p>
          <p>
            Locked notes are encrypted on your device with your PIN or passphrase. AI tools refuse
            them.
          </p>
        </div>
      </PageSection>

      <PageSection lead="With an account" trail="on Skriuw's server.">
        <div className="doc-prose">
          <p>
            An account holds your email address and name, a password hash or the identity from
            GitHub or Google, and your sessions with their IP address and browser. The server runs
            on Cloudflare and may use Better Auth&apos;s service to block sign-in abuse.
          </p>
          <ul>
            <li>
              <strong>Sync</strong> stores your notes, media and settings. End-to-end encryption is
              a setting you turn on. With it on, the server stores encrypted bytes and sees
              identifiers, sizes and timing. With it off, the content is encrypted in transit but
              the server can read it.
            </li>
            <li>
              <strong>Public links</strong> store the note&apos;s text and images without end-to-end
              encryption. Anyone with the link can read them until you stop sharing or the link
              expires.
            </li>
            <li>
              <strong>Calendar reminders</strong> in the browser store your push subscription, the
              send times and an encrypted message. The server does not see event titles.
            </li>
          </ul>
          <p>Server logs record request addresses and errors, not note content.</p>
        </div>
      </PageSection>

      <PageSection lead="Services you connect" trail="from the app.">
        <div className="doc-prose">
          <p>These features contact another company, only after you set them up or use them.</p>
          <ul>
            <li>
              <strong>Remote AI</strong> sends the text you choose to the provider whose API key you
              added. A local Ollama model keeps it on your machine.
            </li>
            <li>
              <strong>Dictation</strong> with an on-device model downloads the model once and keeps
              your audio local. A remote transcription model receives the recording.
            </li>
            <li>
              <strong>Connected calendars</strong> exchange events with Google, Microsoft or Apple.
              Those events are not uploaded to Skriuw&apos;s sync server.
            </li>
            <li>
              <strong>Images from a web address</strong> are downloaded from the site that hosts
              them.
            </li>
            <li>
              <strong>Updates</strong> for the desktop app are checked and downloaded from GitHub.
            </li>
          </ul>
        </div>
      </PageSection>

      <PageSection lead="This website" trail="skriuw.com.">
        <div className="doc-prose">
          <p>
            The website uses Spoar to count page views and a few click events. The apps themselves
            do not.
          </p>
          <p>
            If you choose Allow recording, Spoar also records your visits to this website so they
            can be played back: clicks, scrolling, pointer movement and the layout. Page text and
            form fields are replaced with asterisks. Images keep their address. The app at
            skriuw.com/app and shared notes are not recorded.
          </p>
          <p>
            Nothing is recorded before you allow it. Recordings are stored with Cloudflare, only the
            people who run Skriuw can watch them and they are not deleted automatically. Your choice
            is remembered in your browser.
          </p>
          <RecordingChoice />
        </div>
      </PageSection>

      <PageSection lead="Deleting your data" trail="and reaching us.">
        <div className="doc-prose">
          <p>
            Delete your account in Settings, Account in the desktop or browser app. That removes the
            account, the synced workspace and your public links. Cloudflare can keep database
            history for up to 30 days. Notes on your devices stay until you delete them.
          </p>
          <p>
            To ask what is stored about you, <a href={contactUrl}>open an issue on GitHub</a>.
            Issues are public, so leave personal details out and ask for a private reply. See also
            the <Link href="/terms/">terms</Link>.
          </p>
        </div>
      </PageSection>
    </>
  );
}
