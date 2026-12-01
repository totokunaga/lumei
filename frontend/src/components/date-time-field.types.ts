/** Props of `DateTimeField`. */
export interface DateTimeFieldProps {
  /** What the field sets, for screen readers, e.g. "Date and time". */
  label: string;
  /** The chosen moment, in milliseconds since the epoch. */
  value: number;
  /** Receives the moment the user picked, which may need clamping to `min` and `max`. */
  onChange: (value: number) => void;
  /** The earliest moment offered; any when unset. */
  min?: Date;
  /** The latest moment offered, e.g. now; any when unset. */
  max?: Date;
  /** `'date'` offers only the day, e.g. a fixed expense's first charge; both by default. */
  mode?: 'dateTime' | 'date';
}
