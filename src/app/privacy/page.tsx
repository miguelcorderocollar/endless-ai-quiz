import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy notice",
  description: "What Endless AI stores about you, where, and how to delete it.",
};

const ISSUES = "https://github.com/miguelcorderocollar/endless-ai-quiz/issues";

export default function PrivacyPage() {
  return (
    <main className="frame-x mx-auto max-w-xl py-10 text-body text-paper sm:py-14">
      <p className="label text-muted">Endless AI · updated 15 December 2026</p>
      <h1 className="mt-2 font-display text-title">Privacy notice</h1>
      <p className="mt-4">The data controller is Miguel Cordero Collar, the project owner. For privacy questions or deletion help, contact the owner through <a className="underline" href={ISSUES}>GitHub issues</a>. Do not post your password or private account details publicly.</p>

      <h2 className="mt-8 font-display text-heading">The website</h2>
      <p className="mt-3">The website has no accounts and no sign-in, and it makes no requests to our database. It has no analytics, no advertising and no third-party scripts, and its fonts are served from the website itself. Your play stays on your device. Nothing you answer is uploaded.</p>
      <p className="mt-3">To remember your play, the website stores the following in this browser&apos;s local storage:</p>
      <ul className="mt-3 list-disc space-y-1 pl-5">
        <li>your progress: rating, answers and correct answers counted, streak, the date you last played, the ids of the questions you answered correctly, and your last 100 answers (question id, right or wrong, time);</li>
        <li>the categories you picked in the filter;</li>
        <li>your settings: whether explanations are shown after each answer;</li>
        <li>a copy of the question list, so the profile page opens quickly;</li>
        <li>that you dismissed the install banner;</li>
        <li>that the one-time explanation of the Elo rating has been shown, so it does not appear again;</li>
        <li>if you had an account on the website before sign-in moved to the app, a marker that remembers it so the profile can say so.</li>
      </ul>
      <p className="mt-3">Tab session storage also keeps the current question&apos;s id and a number that sets the order of its options. It goes when the tab closes.</p>
      <p className="mt-3">If you install the website or load it offline, its service worker keeps the pages, scripts, images, fonts and the question bank in the browser&apos;s cache so it opens without a connection. It caches nothing about you. Clearing this site&apos;s data in your browser removes all of the above.</p>
      <p className="mt-3">Vercel hosts the website. Each request for a page or the question file reaches Vercel, which may process technical information such as your IP address and browser details in operational logs.</p>

      <h2 className="mt-8 font-display text-heading">The mobile app</h2>
      <p className="mt-3">The Android app is still in testing and is not yet a public release. You can play it without an account, like the website; your progress is then kept on your phone, not stored on a server. To keep your progress on a server, you create an account with an email address and a password. The sign-in method may change before the public release, and this notice will be updated when it does.</p>
      <p className="mt-3">For an account, the app&apos;s backend, Convex, stores:</p>
      <ul className="mt-3 list-disc space-y-1 pl-5">
        <li>your email address, a hash of your password (never the password itself), a generated account handle and, if you set one, a display name;</li>
        <li>your answers: for each, the question id, its category and difficulty, whether it was right, your rating before and after, and the time;</li>
        <li>your statistics: rating, answers and correct answers counted, streaks, and totals per category;</li>
        <li>sign-in sessions, and counters that rate-limit answers, name changes and failed sign-in attempts.</li>
      </ul>
      <p className="mt-3">Each time you sign in, the app sends the rating and the answered and correct totals kept on your phone. The server keeps only the totals, capped at 1000, and only for an account that has no history yet; it starts your rating from the default value.</p>
      <p className="mt-3">To choose the next questions, the app asks Convex for them and sends the ids of questions you have already seen (up to the last 1000), your category filter and your current rating. This happens signed in or out. It is a read request and none of it is stored, but your IP address reaches Convex with it, and the app also reads the question list, category counts and aggregate statistics the same way.</p>
      <p className="mt-3">The phone keeps in its app storage: your progress, category filter, the question bank, statistics, a queue of answers waiting to be sent, the sign-in tokens, and a cached copy of your profile (handle, display name and role). Convex also hosts the accounts of people who signed up on the website before that moved to the app.</p>
      <p className="mt-3">There is no password reset or email verification yet: a forgotten password means the account cannot be recovered.</p>

      <h2 className="mt-8 font-display text-heading">Retention and deletion</h2>
      <p className="mt-3">Account data stays until the account is deleted. The app can delete your answers and statistics (reset progress) but does not offer account deletion yet, and the website cannot delete accounts. To have an account deleted, ask the project owner through <a className="underline" href={ISSUES}>GitHub issues</a> without posting private details. Deleting removes your profile, email, answers, statistics and authentication records.</p>
      <p className="mt-3">Provider backups and operational logs may remain under Convex and Vercel retention policies; deletion does not erase those copies directly.</p>
      <Link href="/" className="label hit mt-10 inline-block text-signal">back to the game</Link>
    </main>
  );
}
