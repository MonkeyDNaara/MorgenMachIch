"use client";

import { useEffect, useRef, useState } from "react";
import DateField from "@/components/ui/date-field/DateField";
import type { Exercise, Workout } from "@/lib/types/training";
import { WORKOUT_NOTES_MAX } from "@/lib/types/training";
import {
  lineupOf,
  roundCount,
  setAt,
  totals,
  type LastValues,
} from "@/features/training/lib/sessionModel";
import { formatWeight } from "@/features/training/lib/numberInput";
import { formatDay, localDay, workoutTitle } from "@/features/training/lib/trainingSummary";

type FinishSheetProps = {
  open: boolean;
  workout: Workout;
  exercises: Exercise[];
  last: LastValues;
  durationMin: number;
  /** "Mark as completed" with the notes typed here and the training's local day. */
  onComplete: (notes: string | null, date: string) => Promise<void>;
  /** "Keep training", Escape or the backdrop: closes, nothing changes. */
  onClose: () => void;
};

/** Stays in place while many rounds scroll sideways (#573). */
const NAME_COLUMN = "sticky left-0 min-w-28 bg-base-200 pr-2";

/**
 * "Finish training?" (#433, mockup screen 3): duration, sets and reps, a table per round with
 * the reps that beat last time in green, the date (today unless changed, #559), optional notes,
 * then "Mark as completed" or "Keep training". A warm-up shows only its duration (#616).
 * A native modal dialog: focus trapped, Escape closes.
 */
export default function FinishSheet({
  open,
  workout,
  exercises,
  last,
  durationMin,
  onComplete,
  onClose,
}: FinishSheetProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const dateRef = useRef<HTMLDivElement>(null);
  const [notes, setNotes] = useState(workout.notes ?? "");
  // null = today, read again when completing, so a sheet left open past midnight stays right.
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  const today = localDay();
  const date = pickedDate ?? today;
  const [dateInvalid, setDateInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal?.();
    if (!open && dialog.open) dialog.close?.();
  }, [open]);

  const rounds = Array.from({ length: roundCount(workout) }, (_, i) => i + 1);
  const lineup = lineupOf(workout);
  const nameOf = (id: string) => exercises.find((e) => e.id === id)?.name ?? "Exercise";
  const { sets, reps } = totals(workout);
  const tiles: [number, string, string][] = [[durationMin, "min", "duration"]];
  if (!workout.isWarmup) tiles.push([sets, "sets", "sets"], [reps, "reps", "reps"]);

  /** Closing drops what is typed in the date field, so its error goes too. */
  function close() {
    setDateInvalid(false);
    setError(null);
    onClose();
  }

  async function complete() {
    if (dateInvalid) {
      setError("Check the date first, then complete the training.");
      dateRef.current?.querySelector("input")?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onComplete(notes.trim() ? notes.trim() : null, pickedDate ?? localDay());
    } catch {
      setError("The training could not be completed. Check the connection and try again.");
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="finish-title"
      onClose={close}
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
      className="m-auto w-[min(100%-1.5rem,36rem)] rounded-box bg-base-200 p-0 text-base-content shadow-overlay backdrop:bg-black/50"
    >
      {open && (
        <div className="flex max-h-[85dvh] flex-col gap-5 overflow-y-auto p-5">
          <header className="flex flex-col gap-1">
            <p className="font-mono text-eyebrow text-subtle uppercase">
              {formatDay(date)} · {workoutTitle(workout)}
            </p>
            <h2 id="finish-title" className="text-title">
              Finish training?
            </h2>
          </header>

          <dl className="grid auto-cols-fr grid-flow-col gap-2 text-center">
            {tiles.map(([value, unit, label]) => (
              <div key={label} className="flex flex-col rounded-xl surface-sunken p-3">
                <dt className="sr-only">{label}</dt>
                <dd className="text-xl font-semibold tabular-nums">
                  {value} <span className="text-sm font-normal text-muted">{unit}</span>
                </dd>
              </div>
            ))}
          </dl>

          {!workout.isWarmup && (
            <>
              <div className="shrink-0 overflow-x-auto">
                <table className="w-full text-sm">
                  <caption className="sr-only">Reps per round</caption>
                  <thead>
                    <tr className="text-left text-subtle">
                      <th scope="col" className={`${NAME_COLUMN} py-1 font-normal`}>
                        Exercise
                      </th>
                      {rounds.map((round) => (
                        <th
                          key={round}
                          scope="col"
                          className="w-10 min-w-10 py-1 text-right font-normal"
                        >
                          R{round}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {lineup.map((exerciseId, position) => {
                      const weight = setAt(workout, 1, position)?.weightKg ?? null;
                      return (
                        <tr key={exerciseId} className="border-t border-line">
                          <th scope="row" className={`${NAME_COLUMN} py-2 text-left font-normal`}>
                            {nameOf(exerciseId)}
                            {weight !== null && (
                              <span className="text-muted"> · {formatWeight(weight)} kg</span>
                            )}
                          </th>
                          {rounds.map((round) => {
                            const value = setAt(workout, round, position)?.reps ?? null;
                            const before = last.get(exerciseId)?.reps.get(round) ?? null;
                            const better = value !== null && before !== null && value > before;
                            return (
                              <td
                                key={round}
                                className={`py-2 text-right tabular-nums ${
                                  better ? "font-semibold text-success" : ""
                                }`}
                              >
                                {value ?? "–"}
                                {better && (
                                  <span className="sr-only"> (better than last time)</span>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-subtle">
                <span className="font-semibold text-success">Green</span> = better than last time
              </p>
            </>
          )}

          <div className="flex flex-col gap-1.5 text-sm">
            <span aria-hidden>Date</span>
            {/* Room for the line under the field: without it the buttons move up when the field
                loses focus, and a click on "Mark as completed" misses. */}
            <div ref={dateRef} className="min-h-16">
              <DateField
                label="Training date"
                value={date}
                max={today}
                onChange={setPickedDate}
                onInvalidChange={(invalid) => {
                  setDateInvalid(invalid);
                  if (!invalid) setError(null);
                }}
              />
            </div>
          </div>

          <label className="flex flex-col gap-1.5 text-sm">
            Notes (optional)
            <textarea
              value={notes}
              maxLength={WORKOUT_NOTES_MAX}
              onChange={(event) => setNotes(event.target.value)}
              rows={2}
              className="textarea w-full text-base"
            />
          </label>

          {error && (
            <p role="alert" className="text-sm text-error">
              {error}
            </p>
          )}

          <div className="flex flex-col gap-2">
            <button
              type="button"
              className="btn btn-primary min-h-11"
              disabled={busy}
              onClick={() => void complete()}
            >
              {busy ? "Saving…" : "Mark as completed"}
            </button>
            <button
              type="button"
              className="btn btn-ghost min-h-11"
              disabled={busy}
              onClick={close}
            >
              Keep training
            </button>
          </div>
          <p className="text-xs text-subtle">
            Your Second Brain picks it up at the next daily check-in. You can still edit it later.
          </p>
        </div>
      )}
    </dialog>
  );
}
