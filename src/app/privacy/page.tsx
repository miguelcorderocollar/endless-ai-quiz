import Link from "next/link";

export const metadata = { title: "Privacy notice | Endless AI" };

const ISSUES = "https://github.com/miguelcorderocollar/endless-ai-quiz/issues";

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-xl px-6 py-14 text-sm leading-relaxed text-paper">
      <p className="label text-muted">Endless AI · updated 6 December 2026</p>
      <h1 className="mt-3 font-display text-3xl">Privacy notice</h1>
      <p className="mt-4">The data controller is Miguel Cordero Collar, the project owner. For privacy questions or deletion help, contact the owner through <a className="underline" href={ISSUES}>GitHub issues</a>. Do not post your password or private account details publicly.</p>

      <h2 className="mt-8 font-display text-xl">The website</h2>
      <p className="mt-3">The website has no accounts and no sign-in, and it makes no requests to our database. It has no analytics, no advertising and no third-party scripts, and its fonts are served from the website itself. Your play stays on your device. Nothing you answer is uploaded.</p>
      <p className="mt-3">To remember your play, the website stores the following in this browser&apos;s local storage:</p>
      <ul className="mt-3 list-disc space-y-1 pl-5">
        <li>your progress: rating, answers and correct answers counted, streak, the date you last played, the ids of the questions you answered correctly, and your last 100 answers (question id, right or wrong, time);</li>
        <li>the categories you picked in the filter;</li>
        <li>a copy of the question list, so the profile page opens quickly;</li>
        <li>that you dismissed the install banner;</li>
        <li>if you had an account on the website before sign-in moved to the app, a marker that remembers it so the profile can say so.</li>
      </ul>
      <p className="mt-3">Tab session storage also keeps a number that sets the order in which the answers to the current question are shown. It goes when the tab closes.</p>
      <p className="mt-3">If you install the website or load it offline, its service worker keeps the pages, scripts, images, fonts and the question bank in the browser&apos;s cache so it opens without a connection. It caches nothing about you. Clearing this site&apos;s data in your browser removes all of the above.</p>
      <p className="mt-3">Vercel hosts the website. Each request for a page or the question file reaches Vercel, which may process technical information such as your IP address and browser details in operational logs.</p>

      <h2 className="mt-8 font-display text-xl">The mobile app</h2>
      <p className="mt-3">The Android app is still in testing and is not yet a public release. You can play it without an account, like the website; its progress then stays on your phone. To keep your progress on a server, you create an account with an email address and a password. The sign-in method may change before the public release, and this notice will be updated when it does.</p>
      <p className="mt-3">For an account, the app&apos;s backend, Convex, stores:</p>
      <ul className="mt-3 list-disc space-y-1 pl-5">
        <li>your email address, a hash of your password (never the password itself), a generated account handle and, if you set one, a display name;</li>
        <li>your answers: for each, the question id, its category and difficulty, whether it was right, your rating before and after, and the time;</li>
        <li>your statistics: rating, answers and correct answers counted, streaks, and totals per category;</li>
        <li>sign-in sessions, and counters that rate-limit answers and name changes.</li>
      </ul>
      <p className="mt-3">The first time you sign in on a phone with progress already on it, the app sends your answered and correct totals to the account, and the server starts your rating from the default value. The phone also keeps a local copy of your progress, category filter, question bank, statistics and a queue of answers waiting to be sent. While you are signed out, the app still contacts Convex to read the question list and aggregate statistics, which exposes your IP address to it. Convex also hosts the accounts of people who signed up on the website before that moved to the app.</p>
      <p className="mt-3">There is no password reset or email verification yet: a forgotten password means the account cannot be recovered.</p>

      <h2 className="mt-8 font-display text-xl">Retention and deletion</h2>
      <p className="mt-3">Account data stays until the account is deleted. The app can delete your answers and statistics (reset progress) but does not offer account deletion yet, and the website cannot delete accounts. To have an account deleted, ask the project owner through <a className="underline" href={ISSUES}>GitHub issues</a> without posting private details. Deleting removes your profile, email, answers, statistics and authentication records.</p>
      <p className="mt-3">Provider backups and operational logs may remain under Convex and Vercel retention policies; deletion does not erase those copies directly.</p>
      <Link href="/" className="label mt-10 inline-block text-signal">back to the game</Link>
    </main>
  );
}
