import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { routes } from "@/lib/routes";
import { usePageMeta } from "@/lib/usePageMeta";
import { GITHUB_IS_PUBLIC, GITHUB_URL } from "./plans";

const UPDATED = "25 December 2026";

type Section = { title: string; body: ReactNode };

function LegalLayout({ eyebrow, title, intro, sections }: { eyebrow: string; title: string; intro: string; sections: Section[] }) {
  return (
    <article className="mx-auto flex max-w-3xl flex-col gap-10 px-margin-mobile py-16 md:px-8">
      <header className="flex flex-col gap-3">
        <span className="font-mono text-label-mono uppercase tracking-[0.2em] text-primary">{eyebrow}</span>
        <h1 className="font-display text-4xl font-semibold leading-tight text-on-surface">{title}</h1>
        <p className="text-body-lg text-on-surface-variant">{intro}</p>
        <p className="text-body-sm text-on-surface-variant">Last updated {UPDATED}.</p>
        <p className="rounded-lg border border-outline-variant bg-surface-container-low px-4 py-2 text-body-sm text-on-surface-variant">
          Sentinel is a portfolio project run by one person. This page is written in plain language and has not been reviewed by a lawyer, so
          get legal advice before relying on it for a real business.
        </p>
      </header>
      {sections.map((section) => (
        <section key={section.title} className="flex flex-col gap-3">
          <h2 className="text-headline-sm font-semibold text-on-surface">{section.title}</h2>
          <div className="flex flex-col gap-3 text-body-md text-on-surface-variant">{section.body}</div>
        </section>
      ))}
      <p className="border-t border-outline-variant pt-6 text-body-sm text-on-surface-variant">
        See also the{" "}
        <Link to={routes.terms} className="text-primary underline-offset-4 hover:underline">Terms of Service</Link> and the{" "}
        <Link to={routes.privacy} className="text-primary underline-offset-4 hover:underline">Privacy Policy</Link>.
      </p>
    </article>
  );
}

function List({ items }: { items: string[] }) {
  return (
    <ul className="list-disc space-y-1 pl-6">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

const contact = GITHUB_IS_PUBLIC ? (
  <p>
    Questions, or a request to see or delete your data: open an issue at{" "}
    <a href={`${GITHUB_URL}/issues`} target="_blank" rel="noreferrer" className="text-primary underline-offset-4 hover:underline">
      the project's GitHub page
    </a>
    .
  </p>
) : (
  <p>Questions, or a request to see or delete your data: contact the person who runs this Sentinel site.</p>
);

export function TermsPage() {
  usePageMeta("Terms of Service", "The rules for using Sentinel, including consent for monitoring devices.");
  return (
    <LegalLayout
      eyebrow="Legal"
      title="Terms of Service"
      intro="Sentinel lets you monitor and control Windows laptops. These terms say who may use it, and on whose devices."
      sections={[
        {
          title: "Only monitor devices you may monitor",
          body: (
            <>
              <p>
                Sentinel can show a laptop's screen without anyone sitting at it, lock it, browse its files, run scripts on it and, when it is
                marked missing, record where it is. That is powerful, so you may only install the agent on, and use Sentinel with, devices that:
              </p>
              <List
                items={[
                  "you own, or",
                  "belong to your organization and are used by people who have been told, and where the law requires it have agreed, that the device is monitored.",
                ]}
              />
              <p>
                You are responsible for getting that consent and for following the laws that apply to you, such as workplace monitoring and
                privacy rules. Do not use Sentinel to watch another person without their knowledge, to stalk or harass anyone, or to access a
                device you have no right to.
              </p>
            </>
          ),
        },
        {
          title: "Your account",
          body: (
            <>
              <p>
                Keep your password and any two-factor codes private. Owners decide who in their organization is an Admin or Viewer and what
                each role can do, and are responsible for what those people do with it. Tell us if you think your account was taken over.
              </p>
              <p>Running scripts on devices is limited to Owners with two-factor sign-in, and every such action is written to the audit log.</p>
            </>
          ),
        },
        {
          title: "What you must not do",
          body: (
            <List
              items={[
                "Break the law, or use Sentinel to help anyone else do so.",
                "Try to reach another organization's data, or probe, overload or attack the service.",
                "Use Sentinel to run malware, or to hide software from the person using the device.",
                "Resell or share your account in a way that bypasses the limits of your plan.",
              ]}
            />
          ),
        },
        {
          title: "The service is provided as it is",
          body: (
            <>
              <p>
                Sentinel is a portfolio project. It runs on free hosting tiers, may be slow, change or go away without notice, and comes with no
                promise of uptime, support or data retention. Plans and prices on the site are illustrative and no payments are taken.
              </p>
              <p>
                To the fullest extent the law allows, the service is provided without warranties, and the person running it is not liable for
                lost data, lost or locked devices, or any indirect damage. Do not rely on Sentinel as your only way to protect important
                devices or data.
              </p>
            </>
          ),
        },
        {
          title: "Open source",
          body: GITHUB_IS_PUBLIC ? (
            <p>
              The source code is public under the MIT licence on{" "}
              <a href={GITHUB_URL} target="_blank" rel="noreferrer" className="text-primary underline-offset-4 hover:underline">
                GitHub
              </a>
              . The licence covers the code. These terms cover your use of this hosted service.
            </p>
          ) : (
            <p>The code is covered by its own licence. These terms cover your use of this hosted service.</p>
          ),
        },
        {
          title: "Ending your use",
          body: (
            <p>
              You can stop at any time and ask for your account and data to be deleted. We may suspend an account that breaks these terms or
              puts other people at risk. We may update these terms; the date at the top shows the latest version, and continuing to use
              Sentinel means you accept it.
            </p>
          ),
        },
        { title: "Contact", body: contact },
      ]}
    />
  );
}

export function PrivacyPage() {
  usePageMeta("Privacy Policy", "What Sentinel collects from you and your laptops, why, and how to have it deleted.");
  return (
    <LegalLayout
      eyebrow="Legal"
      title="Privacy Policy"
      intro="What Sentinel stores, what it only shows live, who else sees it, and how to have it deleted."
      sections={[
        {
          title: "What we store about you",
          body: (
            <List
              items={[
                "Your email address, name (if you give one) and a salted hash of your password. We never store the password itself.",
                "Your organization, its members and their roles, and the sign-in and security settings you choose (two-factor secrets are encrypted).",
                "An audit log of what people did in the console, for example marking a laptop missing or running a script, so an Owner can review it.",
              ]}
            />
          ),
        },
        {
          title: "What we store about the laptops you add",
          body: (
            <>
              <List
                items={[
                  "Name, Windows version, hardware and installed-software inventory, and the agent's version.",
                  "Performance readings over time (CPU, memory, disk, battery, network) and when it was last online.",
                  "Windows event log entries the agent reports, and the output of scripts you run on it.",
                  "Alerts that fired, and what you set up to receive them (for example a Telegram chat, a webhook, an email address or a browser push subscription).",
                ]}
              />
              <p>
                Processes, services and files are read from the laptop when someone with access opens those pages, and are not kept as a
                history.
              </p>
            </>
          ),
        },
        {
          title: "What is only shown live, and what is optional",
          body: (
            <List
              items={[
                "Live screen view is video from the laptop to the viewer's browser. It is not recorded or saved by Sentinel. Sometimes it passes through a relay server to find a route, and it is encrypted either way.",
                "Location is off by default. The laptop only reports where it is while it has been marked missing, the person marking it ticked the location option, and the laptop's own configuration allows it. Those points are deleted when the laptop is marked found.",
              ]}
            />
          ),
        },
        {
          title: "Who else handles your data",
          body: (
            <>
              <p>Sentinel runs on other companies' services, and your data passes through the ones it needs:</p>
              <List
                items={[
                  "Render (the backend), Vercel (the website) and Neon (the database) host it.",
                  "An email service sends verification and reset emails, when it is configured.",
                  "Web Push services deliver browser notifications, and Telegram or your own webhook receive alerts if you set those up.",
                  "A relay (TURN) server may carry live-view video when no direct route exists, when one is configured.",
                ]}
              />
              <p>We do not sell your data and do not run advertising or tracking cookies.</p>
            </>
          ),
        },
        {
          title: "Cookies and sign-in",
          body: (
            <p>
              Sentinel keeps you signed in with a short-lived token and a refresh token. It stores your theme choice in the browser. There are
              no advertising or analytics cookies.
            </p>
          ),
        },
        {
          title: "How long we keep it",
          body: (
            <p>
              Performance history and the audit log are trimmed after a set time. Removing a device deletes its stored readings, and deleting
              an account or organization removes its data. You can also ask for everything about you to be deleted.
            </p>
          ),
        },
        {
          title: "Your choices",
          body: (
            <p>
              You can ask to see, correct or delete your data at any time. If your employer or organization runs Sentinel on your laptop, they
              decide what is monitored, so ask them first about what they collect, and they must follow the rules in the{" "}
              <Link to={routes.terms} className="text-primary underline-offset-4 hover:underline">
                Terms of Service
              </Link>
              .
            </p>
          ),
        },
        { title: "Contact", body: contact },
      ]}
    />
  );
}
