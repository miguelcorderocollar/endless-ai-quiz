import { COPY, HEADLINES, formatCount, lede } from "@/lib/landing/copy";
import type { LandingFacts } from "@/lib/landing/facts";
import { sourceHref, sourceLabel } from "@/lib/questions/source";
import { LandingFrame, PlayCta, SOFT, type Direction } from "./parts";

/**
 * Direction B, editorial: the page is set like the front of a printed
 * quarterly. One very large serif line, a table of contents that is the
 * category list with its real counts, and one question printed with its answer
 * and its source as the specimen. No script of its own: it is all type.
 */
export function DirectionB({ facts, review }: { facts: LandingFacts; review?: Direction }) {
  // The last sample is the specimen, so A's playable one is not repeated here.
  const specimen = facts.samples.at(-1);
  const specimenHref = specimen ? sourceHref(specimen.source) : null;
  const [lead, ...rest] = HEADLINES.b.split("cites its sources");

  return (
    <LandingFrame review={review} wide="max-w-3xl">
      <p className="label flex flex-wrap justify-between gap-x-6 gap-y-1 border-b border-ink-line py-3 text-muted">
        <span>{COPY.kicker}</span>
        {facts.count > 0 ? (
          <span>
            {formatCount(facts.count)} {COPY.stats.questions} · {facts.categories.length}{" "}
            {COPY.stats.categories}
          </span>
        ) : null}
      </p>

      <section className="stagger pt-12 sm:pt-20">
        <h1 className="font-display text-[3.25rem] leading-[0.98] tracking-tight text-balance sm:text-8xl">
          {lead}
          <em className="text-signal">cites its sources</em>
          {rest.join("")}
        </h1>
        <p className="mt-8 max-w-xl font-display text-2xl leading-snug text-paper/85 sm:text-[1.7rem]">
          {lede(facts)}
        </p>
        <PlayCta className="mt-9" />
      </section>

      <section aria-labelledby="how" className="mt-20 border-t border-ink-line pt-6">
        <h2 id="how" className="label text-muted">
          {COPY.how.heading}
        </h2>
        <ol className="mt-2">
          {COPY.how.steps.map((step, i) => (
            <li
              key={step.title}
              className="grid grid-cols-[3.25rem_1fr] items-baseline gap-x-4 border-b border-ink-line py-6 sm:grid-cols-[5rem_10rem_1fr]"
            >
              <span aria-hidden="true" className="font-display text-5xl text-signal italic sm:text-6xl">
                {i + 1}
              </span>
              <h3 className="font-display text-3xl">{step.title}</h3>
              <p className={`col-start-2 mt-1 leading-relaxed sm:col-start-3 sm:mt-0 ${SOFT}`}>
                {step.body}
              </p>
            </li>
          ))}
        </ol>
      </section>

      {specimen ? (
        <section aria-labelledby="specimen" className="mt-16">
          <h2 id="specimen" className="label text-muted">
            {COPY.specimen.heading}
          </h2>
          <figure className="mt-5 border-l-2 border-signal pl-5 sm:pl-8">
            <blockquote>
              <p className="font-display text-3xl leading-tight text-balance italic sm:text-4xl">
                {specimen.text}
              </p>
            </blockquote>
            <figcaption className="mt-5">
              <p className="label text-signal">{specimen.answer}</p>
              <p className={`mt-2 max-w-xl leading-relaxed ${SOFT}`}>{specimen.explanation}</p>
              {specimenHref ? (
                <a
                  href={specimenHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="label mt-4 inline-block text-muted underline decoration-ink-line underline-offset-4 transition-colors hover:text-signal"
                >
                  {sourceLabel(specimen.source)} <span aria-hidden="true">↗</span>
                </a>
              ) : null}
            </figcaption>
          </figure>
        </section>
      ) : null}

      {facts.categories.length > 0 ? (
        <section aria-labelledby="covers" className="mt-16 border-t border-ink-line pt-6">
          <h2 id="covers" className="label text-muted">
            {COPY.categories.heading}
          </h2>
          <ul className="mt-4 grid gap-x-12 sm:grid-cols-2">
            {facts.categories.map((c) => (
              <li key={c.key} className="flex items-baseline gap-3 py-1.5">
                <span className="font-display text-2xl">{c.label}</span>
                <span aria-hidden="true" className="flex-1 border-b border-dotted border-paper/25" />
                <span className="font-mono text-sm text-muted">{c.count}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="mt-16 grid gap-10 border-t border-ink-line pt-6 sm:grid-cols-2">
        <section>
          <h2 className="font-display text-3xl">{COPY.install.heading}</h2>
          <p className={`mt-2 leading-relaxed ${SOFT}`}>{COPY.install.body}</p>
        </section>
        <section>
          <h2 className="font-display text-3xl">
            {COPY.phones.heading}, <em className="text-signal">{COPY.phones.kicker}</em>
          </h2>
          <p className={`mt-2 leading-relaxed ${SOFT}`}>{COPY.phones.body}</p>
        </section>
      </div>

      <section className="mt-20">
        <h2 className="font-display text-5xl italic sm:text-6xl">{COPY.closing.heading}</h2>
        <PlayCta className="mt-7" />
      </section>
    </LandingFrame>
  );
}
