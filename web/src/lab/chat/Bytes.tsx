import { BYTES } from './bytes.ts'

// The plan's D17 lines today, and its placeholder for the sign-in's (web/src/app/privacy.test.ts).
const SAMPLES = 14_350
const ON_DEMAND = 14_500

const kb = (bytes: number) => `${bytes.toLocaleString('en')} B`

/**
 * What chat would weigh (PR 0 item 5), measured: each part built on its own and weighed as the
 * site's budget weighs it (see scripts/lab-chat-bytes.ts), for the plan's D17. Nothing here ships:
 * the lab only shows the numbers.
 */
export function Bytes() {
  const signIn = BYTES.find(({ line }) => line === 'the sign-in (JS)')
  return (
    <section className="ab-lab-words" aria-labelledby="ab-lab-bytes-title">
      <h2 id="ab-lab-bytes-title">What chat would weigh (D17)</h2>
      <p className="ab-lab-note">
        Measured on this branch, brotli at quality 11, as the site’s budget weighs its files. Only a
        reader who opens chat would download the first; only someone who signs in, the second.
      </p>
      <section className="ab-lab-word-group">
        <h3>The packages, with only the parts later PRs use</h3>
        <dl>
          {BYTES.map(({ what, line, brotli, minified }) => (
            <div key={what}>
              <dt>{kb(brotli)}</dt>
              <dd>
                {what}. Budget line: {line}. {kb(minified)} before compression.
              </dd>
            </div>
          ))}
        </dl>
      </section>
      {signIn && (
        <p className="ab-lab-note">
          D17 A asks for the sign-in’s line to be the lab’s measure plus 3%:{' '}
          {kb(Math.ceil(signIn.brotli * 1.03))}. Today the on-demand line holds the samples,{' '}
          {kb(SAMPLES)} of {kb(ON_DEMAND)}, and stays as it is.
        </p>
      )}
    </section>
  )
}
