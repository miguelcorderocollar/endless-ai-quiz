import { APPS_SECTION_ID, COPY, HEADLINE, formatCount, lede } from "@/lib/landing/copy";
import type { LandingFacts } from "@/lib/landing/facts";
import { LandingFrame, PlayCta, SOFT } from "./parts";
import { SampleQuestion } from "./SampleQuestion";

/**
 * The landing page, product-led: the hero is the product. One line says what it is,
 * and beside it sits a real question the visitor can answer before deciding
 * anything. The rest is three numbers, three steps and what is coming.
 */
export function Landing({ facts }: { facts: LandingFacts }) {
  const sample = facts.samples[0];
  const stats = [
    { value: facts.count, label: COPY.stats.questions },
    { value: facts.categories.length, label: COPY.stats.categories },
    { value: facts.sourced, label: COPY.stats.sourced },
  ].filter((s) => s.value > 0);

  return (
    <LandingFrame>
      <section className="grid items-center gap-10 pt-10 lg:grid-cols-[1fr_minmax(0,27rem)] lg:gap-16 lg:pt-20">
        <div className="stagger">
          <p className="label text-muted">{COPY.kicker}</p>
          <h1 className="mt-4 font-display text-[2.75rem] leading-[1.04] text-balance sm:text-6xl lg:text-7xl">
            {HEADLINE}
          </h1>
          <p className={`mt-5 max-w-md text-lg leading-relaxed ${SOFT}`}>{lede(facts)}</p>
          <PlayCta className="mt-8" />
        </div>
        {sample ? <SampleQuestion question={sample} /> : null}
      </section>

      {stats.length > 0 ? (
        <dl className="mt-16 grid grid-cols-3 gap-4 border-y border-ink-line py-7 lg:mt-24">
          {stats.map((s) => (
            <div key={s.label} className="flex flex-col-reverse gap-1">
              <dt className="label text-muted">{s.label}</dt>
              <dd className="font-display text-4xl sm:text-5xl">{formatCount(s.value)}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      <section aria-labelledby="how" className="mt-16">
        <h2 id="how" className="label text-muted">
          {COPY.how.heading}
        </h2>
        <ol className="mt-6 grid gap-8 sm:grid-cols-3">
          {COPY.how.steps.map((step, i) => (
            <li key={step.title}>
              <span className="label text-signal">0{i + 1}</span>
              <h3 className="mt-2 font-display text-2xl">{step.title}</h3>
              <p className={`mt-2 text-sm leading-relaxed ${SOFT}`}>{step.body}</p>
            </li>
          ))}
        </ol>
      </section>

      {facts.categories.length > 0 ? (
        <section aria-labelledby="covers" className="mt-16">
          <h2 id="covers" className="label text-muted">
            {COPY.categories.heading}
          </h2>
          <ul className="mt-5 flex flex-wrap gap-2">
            {facts.categories.map((c) => (
              <li key={c.key} className="border border-ink-line px-3 py-1.5 text-sm">
                {c.label} <span className="label ml-1 text-muted">{c.count}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="mt-16 grid gap-px border border-ink-line bg-ink-line sm:grid-cols-2">
        <section className="bg-ink p-6">
          <h2 className="font-display text-2xl">{COPY.install.heading}</h2>
          <p className={`mt-2 text-sm leading-relaxed ${SOFT}`}>{COPY.install.body}</p>
        </section>
        <section
          id={APPS_SECTION_ID}
          aria-labelledby={`${APPS_SECTION_ID}-heading`}
          className="scroll-mt-6 bg-ink p-6 target:outline target:outline-1 target:outline-signal"
        >
          <p className="label text-signal">{COPY.phones.kicker}</p>
          <h2 id={`${APPS_SECTION_ID}-heading`} className="mt-2 font-display text-2xl">
            {COPY.phones.heading}
          </h2>
          <p className={`mt-2 text-sm leading-relaxed ${SOFT}`}>{COPY.phones.body}</p>
        </section>
      </div>

      <section className="mt-16">
        <h2 className="font-display text-4xl sm:text-5xl">{COPY.closing.heading}</h2>
        <PlayCta className="mt-6" />
      </section>
    </LandingFrame>
  );
}
