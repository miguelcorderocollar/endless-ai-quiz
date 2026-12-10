import { COPY, HEADLINES, formatCount, lede } from "@/lib/landing/copy";
import type { LandingFacts } from "@/lib/landing/facts";
import { STARTING_ELO, TIERS } from "@/lib/quiz/elo";
import { AttractLoop } from "./AttractLoop";
import { LandingFrame, PlayCta, SOFT, type Direction } from "./parts";

/**
 * Direction C, motion-led: the page plays. The quiz runs itself in the hero
 * with the Elo ticking, the categories pass on a signal-coloured band, and the
 * tiers are drawn as the staircase a player climbs. Every moving part stops
 * for `prefers-reduced-motion` and for the pause button (`landing.css`).
 */
export function DirectionC({ facts, review }: { facts: LandingFacts; review?: Direction }) {
  const loop = facts.samples.slice(0, 3);
  const [lead, tail] = HEADLINES.c.split("actually");
  const stats = [
    { value: facts.count, label: COPY.stats.questions },
    { value: facts.categories.length, label: COPY.stats.categories },
    { value: facts.sourced, label: COPY.stats.sourced },
  ].filter((s) => s.value > 0);

  return (
    <LandingFrame review={review} className="landing-c">
      <section className="grid items-center gap-10 pt-10 lg:grid-cols-[1fr_minmax(0,26rem)] lg:gap-14 lg:pt-16">
        <div className="stagger">
          <p className="label text-muted">{COPY.kicker}</p>
          <h1 className="mt-4 font-display text-[3rem] leading-none text-balance sm:text-7xl lg:text-[5.5rem]">
            {lead}
            <span className="hl">actually</span>
            {tail}
          </h1>
          <p className={`mt-6 max-w-md text-lg leading-relaxed ${SOFT}`}>{lede(facts)}</p>
          <PlayCta className="mt-8" />
        </div>
        <AttractLoop questions={loop} />
      </section>

      {facts.categories.length > 0 ? (
        <section aria-labelledby="covers" className="marquee mt-16 bg-signal py-3 text-ink">
          <h2 id="covers" className="sr-only">
            {COPY.categories.heading}
          </h2>
          <div className="marquee-track">
            {[false, true].map((dup) => (
              <ul key={String(dup)} aria-hidden={dup || undefined} data-dup={dup || undefined}>
                {facts.categories.map((c) => (
                  <li key={c.key} className="label">
                    {c.label} <span className="opacity-60">{c.count}</span>
                    <span aria-hidden="true" className="mx-5 opacity-60">
                      /
                    </span>
                  </li>
                ))}
              </ul>
            ))}
          </div>
        </section>
      ) : null}

      {stats.length > 0 ? (
        <dl className="mt-10 grid gap-3 sm:grid-cols-3">
          {stats.map((s) => (
            <div key={s.label} className="tile flex flex-col-reverse gap-1 border border-ink-line p-5">
              <dt className="label text-muted">{s.label}</dt>
              <dd className="font-display text-6xl">{formatCount(s.value)}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      <section aria-labelledby="how" className="mt-16">
        <h2 id="how" className="font-display text-4xl sm:text-5xl">
          {COPY.how.heading}
        </h2>
        <ol className="mt-6 grid gap-3 sm:grid-cols-3">
          {COPY.how.steps.map((step, i) => (
            <li key={step.title} className="tile border border-ink-line p-5">
              <span className="font-display text-5xl text-signal">{i + 1}</span>
              <h3 className="mt-3 font-display text-2xl">{step.title}</h3>
              <p className={`mt-2 text-sm leading-relaxed ${SOFT}`}>{step.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="tiers" className="mt-16">
        <h2 id="tiers" className="font-display text-4xl sm:text-5xl">
          {COPY.tiers.heading}
        </h2>
        <ol className="stairs mt-6 grid grid-cols-2 items-end gap-2 sm:grid-cols-6">
          {TIERS.map((tier, i) => {
            const start = tier.min === STARTING_ELO;
            return (
              <li
                key={tier.name}
                style={{ "--step": i } as React.CSSProperties}
                className={`stair flex flex-col justify-end border p-3 ${
                  start ? "border-signal text-signal" : "border-ink-line"
                }`}
              >
                <span className="font-display text-xl leading-tight">{tier.name}</span>
                <span className="label mt-1 text-muted">
                  {tier.min}+{start ? ` · ${COPY.tiers.start}` : ""}
                </span>
              </li>
            );
          })}
        </ol>
      </section>

      <div className="mt-16 grid gap-3 sm:grid-cols-2">
        <section className="tile border border-ink-line p-6">
          <h2 className="font-display text-3xl">{COPY.install.heading}</h2>
          <p className={`mt-2 text-sm leading-relaxed ${SOFT}`}>{COPY.install.body}</p>
        </section>
        <section className="tile border border-ink-line p-6">
          <p className="label text-signal">{COPY.phones.kicker}</p>
          <h2 className="mt-2 font-display text-3xl">{COPY.phones.heading}</h2>
          <p className={`mt-2 text-sm leading-relaxed ${SOFT}`}>{COPY.phones.body}</p>
        </section>
      </div>

      <section className="mt-16 border border-signal p-6 sm:p-10">
        <h2 className="font-display text-5xl sm:text-6xl">{COPY.closing.heading}</h2>
        <PlayCta className="mt-6" />
      </section>
    </LandingFrame>
  );
}
