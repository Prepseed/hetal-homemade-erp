import { DatePicker, type DatePickerProps } from "./DatePicker";
import { DateRangePicker, type DateRangePickerProps } from "./DateRangePicker";
import { DateTimePicker, type DateTimePickerProps } from "./DateTimePicker";
import { SpanPicker, type SpanPickerProps } from "./SpanPicker";
import { TimePicker, type TimePickerProps } from "./TimePicker";

export type PickerProps =
  | ({ mode?: "date"; range?: false } & DatePickerProps)
  | ({ mode: "time"; range?: false } & TimePickerProps)
  | ({ mode: "datetime"; range?: false } & DateTimePickerProps)
  | ({ mode?: "date"; range: true } & DateRangePickerProps)
  | ({ range: true } & SpanPickerProps);

/**
 * The one date / time field. `mode` says what is picked, `range` whether it is one value or a from / to pair.
 *
 * ```tsx
 * <Picker value={date} onChange={setDate} />                                   // YYYY-MM-DD
 * <Picker mode="time" value={time} onChange={setTime} />                       // HH:mm
 * <Picker mode="datetime" value={at} onChange={setAt} />                       // YYYY-MM-DDTHH:mm
 * <Picker range from={from} to={to} onChange={({ from, to }) => ...} />        // and mode="time" / "datetime"
 * ```
 */
export function Picker(props: PickerProps) {
  if (props.range) {
    if (props.mode === "time" || props.mode === "datetime") {
      const { range: _range, ...rest } = props;
      return <SpanPicker {...rest} />;
    }
    const { range: _range, mode: _mode, ...rest } = props;
    return <DateRangePicker {...rest} />;
  }
  if (props.mode === "time") {
    const { range: _range, mode: _mode, ...rest } = props;
    return <TimePicker {...rest} />;
  }
  if (props.mode === "datetime") {
    const { range: _range, mode: _mode, ...rest } = props;
    return <DateTimePicker {...rest} />;
  }
  const { range: _range, mode: _mode, ...rest } = props;
  return <DatePicker {...rest} />;
}
