import type { Ref } from 'react'
import { SWITCHES, type Options } from './switches.ts'

/**
 * The switches, in a modal dialog of their own: a sheet at the foot of a phone's screen, a column
 * at the right of a laptop's. Opened from the lab's bar, or from the card (see ChatCard), it
 * stands over the card, so a pick can be changed mid-chat. Each switch is a group of radio buttons
 * headed by its decision's number, with the plan's recommendation marked and its trade-off below;
 * the state and the width, which have many options, are lists to pick from.
 */
export function Panel({
  options,
  onChoose,
  dialog,
}: {
  options: Options
  onChoose: (key: keyof Options, value: string) => void
  dialog: Ref<HTMLDialogElement>
}) {
  return (
    <dialog ref={dialog} className="ab-lab-panel" aria-labelledby="ab-lab-panel-title">
      <div className="ab-lab-panel-head">
        <h2 id="ab-lab-panel-title">Switches</h2>
        <form method="dialog">
          <button type="submit" className="ab-lab-button">
            Done
          </button>
        </form>
      </div>
      <p className="ab-lab-note">
        Each starts on the plan’s recommendation. Your picks stay in the address, so a reload or a
        link keeps them.
      </p>
      {SWITCHES.map(({ key, decision, legend, options: choices, note, select }) => (
        <fieldset key={key} className="ab-lab-switch" data-switch={key}>
          <legend>
            <b>{decision}</b> {legend}
          </legend>
          {select ? (
            <select
              className="ab-lab-select"
              name={key}
              aria-label={legend}
              value={options[key]}
              onChange={(event) => onChoose(key, event.target.value)}
            >
              {choices.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          ) : (
            choices.map(({ value, label, recommended, disabled }) => (
              <label key={value} className="ab-lab-choice">
                <input
                  type="radio"
                  name={key}
                  value={value}
                  disabled={disabled}
                  checked={options[key] === value}
                  onChange={() => onChoose(key, value)}
                />
                <span>
                  {label}
                  {recommended && <small className="ab-lab-rec"> Recommended</small>}
                </span>
              </label>
            ))
          )}
          <p className="ab-lab-note">{note}</p>
        </fieldset>
      ))}
    </dialog>
  )
}
