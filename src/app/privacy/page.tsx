import Link from "next/link";

export const metadata = { title: "Privacy notice | Endless AI" };

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-xl px-6 py-14 text-sm leading-relaxed text-paper">
      <p className="label text-muted">Endless AI · updated 6 December 2026</p>
      <h1 className="mt-3 font-display text-3xl">Privacy notice</h1>
      <p className="mt-4">The data controller is Miguel Cordero Collar, the project owner. For privacy questions or deletion help, contact the owner through <a className="underline" href="https://github.com/miguelcorderocollar/endless-ai-quiz/issues">GitHub issues</a>. Do not post your password or private account details publicly.</p>
      <h2 className="mt-8 font-display text-xl">What we store</h2>
      <p className="mt-3">The website has no accounts and no sign-in. Everything it keeps, your progress, recent answers, category filter, question bank and install preferences, stays in this browser&apos;s storage and is never sent to us. Clearing the site data removes it.</p>
      <p className="mt-3">Accounts exist only for people who signed up on the website before sign-in moved to the mobile app, and for testers of the mobile app while it is private. For those accounts we store your email, a password hash, an account handle, any display name you chose, your answers, question identifiers, correctness, rating changes and timestamps, and authentication sessions and rate limits.</p>
      <h2 className="mt-8 font-display text-xl">Where and why</h2>
      <p className="mt-3">Vercel hosts the website. Convex hosts the database and authentication for those accounts and the mobile app. Requests to these services include technical information such as your IP address and browser details, which the providers may process in operational logs.</p>
      <h2 className="mt-8 font-display text-xl">Retention and deletion</h2>
      <p className="mt-3">Account data stays until the account is deleted. The website can no longer delete accounts. If you have one and want it deleted, ask the project owner through <a className="underline" href="https://github.com/miguelcorderocollar/endless-ai-quiz/issues">GitHub issues</a> without posting private details; the owner deletes your profile, email, answers, statistics and authentication records. The mobile app will offer account deletion itself.</p>
      <p className="mt-3">Provider backups and operational logs may remain under Convex and Vercel retention policies; deletion does not erase those copies directly.</p>
      <Link href="/" className="label mt-10 inline-block text-signal">back to the game</Link>
    </main>
  );
}
