"use client";

import { useRadioGroupKeys } from "@/hooks/useRadioGroupKeys";

type PeriodSelectProps<T extends string> = {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (period: T) => void;
};

/**
 * Segmented period switch (#217), e.g. 7 days / 30 days / All. One instance drives several
 * cards: chart and label breakdown (#218), or all training stats (#574). Keyboard: one
 * tab stop, arrow keys and Home/End change the period (#272).
 */
export default function PeriodSelect<T extends string>({
  options,
  value,
  onChange,
}: PeriodSelectProps<T>) {
  const radios = useRadioGroupKeys({
    count: options.length,
    selectedIndex: options.findIndex((option) => option.value === value),
    onSelect: (index) => onChange(options[index].value),
  });

  return (
    <div
      role="radiogroup"
      aria-label="Period"
      {...radios.groupProps}
      className="inline-flex rounded-full surface-sunken p-0.5"
    >
      {options.map((option, index) => (
        <button
          key={option.value}
          {...radios.itemProps(index)}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={`cursor-pointer rounded-full px-3 py-1 text-xs outline-none! transition-colors focus-visible:shadow-focus ${
            value === option.value
              ? "bg-base-300 text-base-content shadow-raised-sm"
              : "text-subtle hover:text-base-content"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
